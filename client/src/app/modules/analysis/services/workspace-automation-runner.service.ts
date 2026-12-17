import { EnvironmentInjector, Injectable } from "@angular/core";
import { MatDialog } from "@angular/material/dialog";
import { Router } from "@angular/router";
import { filter, firstValueFrom, timeout } from "rxjs";

import { ScanItem } from "src/app/generated-protos/scan";
import { ScanListReq } from "src/app/generated-protos/scan-msgs";
import { ScanFile } from "src/app/generated-protos/scan-file";
import { ScreenConfiguration } from "src/app/generated-protos/screen-configuration";
import { ScreenConfigurationWriteReq } from "src/app/generated-protos/screen-configuration-msgs";
import { WidgetData } from "src/app/generated-protos/widget-data";
import { WorkspaceAutomation, WorkspaceAutomationRun_Status } from "src/app/generated-protos/workspace-automation";

import { TabLinks } from "src/app/models/TabLinks";
import { AnalysisLayoutService, APICachedDataService, APIDataService, SnackbarService } from "src/app/modules/pixlisecore/pixlisecore.module";
import { ScanFilesService } from "src/app/modules/datasets/services/scan-files.service";
import { DuplicateDatasetProducts, WorkspaceService } from "src/app/modules/analysis/services/workspaces.service";
import { WorkspaceAutomationService } from "src/app/modules/analysis/services/workspace-automation.service";
import { WorkspaceChartImageExporterService } from "src/app/modules/analysis/services/workspace-chart-image-exporter.service";
import { SearchableListItem } from "src/app/modules/pixlisecore/components/atoms/searchable-list/searchable-list.component";
import { RenderCancelledError, sleep } from "src/app/modules/widget/services/offscreen-render.utils";
import { ExportProgressTracker } from "src/app/modules/widget/components/widget-export-dialog/export-progress-dialog/export-progress-tracker";
import {
  ExportProgressDialogComponent,
  ExportProgressDialogData,
} from "src/app/modules/widget/components/widget-export-dialog/export-progress-dialog/export-progress-dialog.component";
import { AutomationProduct, getEnabledAutomationExports } from "src/app/modules/analysis/services/workspace-automation-exports";

// How much of each automation's progress bar is rendering (the rest is creating the workspace and uploading)
const RENDER_SHARE = 0.85;
const UPLOAD_CONCURRENCY = 4;

// Generates automated workspaces for a scan: copies the template workspace swapping in the scan, opens it, renders
// every chart (which runs & caches all expressions), then attaches the exported products to the scan as files
@Injectable({
  providedIn: "root",
})
export class WorkspaceAutomationRunnerService {
  private _running = false;

  constructor(
    private _router: Router,
    private _dialog: MatDialog,
    private _dataService: APIDataService,
    private _cachedDataService: APICachedDataService,
    private _analysisLayoutService: AnalysisLayoutService,
    private _snackService: SnackbarService,
    private _workspaceService: WorkspaceService,
    private _automationService: WorkspaceAutomationService,
    private _chartExporter: WorkspaceChartImageExporterService,
    private _scanFilesService: ScanFilesService
  ) {}

  get isRunning(): boolean {
    return this._running;
  }

  // Injector must be one that can create widgets (eg from the analysis page)
  async run(scanId: string, automationIds: string[], injector: EnvironmentInjector): Promise<void> {
    if (this._running) {
      this._snackService.openWarning("Automated workspaces are already being generated");
      return;
    }
    this._running = true;

    const abort = new AbortController();
    const tracker = new ExportProgressTracker();
    tracker.update({ percent: 0, message: "Preparing automated workspaces" });

    const dialogRef = this._dialog.open<ExportProgressDialogComponent, ExportProgressDialogData>(ExportProgressDialogComponent, {
      data: { tracker, title: "Generating Workspaces", onCancel: () => abort.abort() },
      // We navigate to the generated workspace while running, which would otherwise close the dialog
      closeOnNavigation: false,
    });

    let lastWorkspaceId = "";
    const failures: string[] = [];

    try {
      const [allAutomations, scanList] = await Promise.all([
        firstValueFrom(this._automationService.listAutomations()),
        firstValueFrom(this._cachedDataService.getScanList(ScanListReq.create({}))),
      ]);

      const scan = scanList.scans.find(s => s.id === scanId);
      if (!scan) {
        throw new Error(`Scan ${scanId} not found`);
      }

      const automations = automationIds.map(id => allAutomations.find(a => a.id === id)).filter((a): a is WorkspaceAutomation => !!a);
      for (let i = 0; i < automations.length; i++) {
        if (abort.signal.aborted) {
          break;
        }

        const automation = automations[i];
        const prefix = automations.length > 1 ? `[${i + 1}/${automations.length}] ${automation.name}: ` : `${automation.name}: `;
        const report = (fraction: number, message: string, completed?: number, total?: number) => {
          tracker.update({ percent: Math.round(((i + fraction) / automations.length) * 100), message: prefix + message, completed, total });
        };

        try {
          const workspaceId = await this.runAutomation(automation, scan, injector, abort.signal, report);
          lastWorkspaceId = workspaceId;
        } catch (err) {
          const cancelled = err instanceof RenderCancelledError || abort.signal.aborted;
          const reason = cancelled ? "Cancelled" : err instanceof Error ? err.message : String(err);
          failures.push(`${automation.name}: ${reason}`);
          report(1, `Failed: ${reason}`);

          // Record the failure so it isn't left as "running", unless we never managed to start it
          if (!(err instanceof RunStartError)) {
            await firstValueFrom(
              this._automationService.writeRun({
                automationId: automation.id,
                scanId: scan.id,
                status: WorkspaceAutomationRun_Status.ERROR,
                message: reason,
              })
            ).catch(writeErr => console.error("Failed to record automation run error", writeErr));
          }

          if (cancelled) {
            break;
          }
        }
      }
    } catch (err) {
      failures.push(err instanceof Error ? err.message : String(err));
    } finally {
      this._running = false;
      tracker.finish(abort.signal.aborted ? "cancelled" : "complete");
    }

    if (failures.length > 0) {
      this._snackService.openError("Some automated workspaces failed to generate", failures.join("\n"));
    } else {
      this._snackService.openSuccess("Automated workspaces generated", "Exported files were attached to the scan");
      setTimeout(() => dialogRef.close(), 1500);
    }

    // Leave the user on the (last) generated workspace
    if (lastWorkspaceId && this._analysisLayoutService.activeScreenConfigurationId$.value !== lastWorkspaceId) {
      this._router.navigate([TabLinks.analysis], { queryParams: { id: lastWorkspaceId } });
    }
  }

  private async runAutomation(
    automation: WorkspaceAutomation,
    scan: ScanItem,
    injector: EnvironmentInjector,
    signal: AbortSignal,
    report: (fraction: number, message: string, completed?: number, total?: number) => void
  ): Promise<string> {
    report(0, "Starting");
    let previousFileIds: string[] = [];
    try {
      const runs = await firstValueFrom(this._automationService.listRunsForScan(scan.id));
      previousFileIds = runs.find(r => r.automationId === automation.id)?.fileIds || [];

      await firstValueFrom(
        this._automationService.writeRun({ automationId: automation.id, scanId: scan.id, status: WorkspaceAutomationRun_Status.RUNNING })
      );
    } catch (err) {
      throw new RunStartError(err instanceof Error ? err.message : String(err));
    }

    report(0.02, "Creating workspace from template");
    const workspace = await this.createWorkspace(automation, scan);

    report(0.05, "Opening workspace");
    await this._router.navigate([TabLinks.analysis], { queryParams: { id: workspace.id, scan_id: scan.id } });
    await firstValueFrom(
      this._analysisLayoutService.activeScreenConfiguration$.pipe(
        filter(config => config?.id === workspace.id && config.layouts.length > 0),
        timeout(60000)
      )
    );
    // Give the page a moment to load scan/quant data before we start rendering
    await sleep(2000);

    let pptxTemplate: File | null = null;
    if (automation.exportPptx && automation.pptxTemplateName) {
      report(0.07, "Downloading PowerPoint template");
      pptxTemplate = await firstValueFrom(this._automationService.downloadTemplate(automation));
    }

    const result = await firstValueFrom(
      this._chartExporter.exportCharts(
        injector,
        { chartImages: automation.exportChartImages, pptxTemplate, pptxFileName: automation.name },
        progress => report(0.08 + (progress.percent / 100) * (RENDER_SHARE - 0.08), progress.message, progress.completed, progress.total),
        signal
      )
    );

    report(RENDER_SHARE, "Uploading files to scan");
    const products = getEnabledAutomationExports(automation).flatMap(exp => exp.getProducts(automation, result));

    const fileIds = await this.uploadProducts(scan.id, products, previousFileIds, (done, total) =>
      report(RENDER_SHARE + (done / Math.max(total, 1)) * (1 - RENDER_SHARE - 0.01), `Uploaded ${done}/${total} files`)
    );

    const warnings = result.failed.map(f => `${f.label}: ${f.reason}`).join("\n");
    await firstValueFrom(
      this._automationService.writeRun({
        automationId: automation.id,
        scanId: scan.id,
        status: WorkspaceAutomationRun_Status.COMPLETE,
        workspaceId: workspace.id,
        fileIds,
        message: warnings,
      })
    );

    report(1, result.failed.length > 0 ? `Complete, ${result.failed.length} chart(s) failed` : "Complete");
    return workspace.id;
  }

  // Copies the template workspace, swapping the automation's replaced scans (and their ROIs, quants, images) for the new scan
  private async createWorkspace(automation: WorkspaceAutomation, scan: ScanItem): Promise<ScreenConfiguration> {
    const { workspace, products } = await firstValueFrom(this._workspaceService.fetchWorkspaceProducts(automation.templateWorkspaceId));
    if (!workspace) {
      throw new Error("Template workspace not found");
    }

    const productsByDataset: { [scanId: string]: DuplicateDatasetProducts } = {};
    const searchableROIs: { [scanId: string]: SearchableListItem[] } = {};
    const searchableQuants: { [scanId: string]: SearchableListItem[] } = {};
    const searchableImages: { [scanId: string]: SearchableListItem[] } = {};
    Object.entries(products).forEach(([datasetId, datasetProducts]) => {
      productsByDataset[datasetId] = {
        rois: datasetProducts.workspaceROIs,
        quants: datasetProducts.workspaceQuants,
        images: datasetProducts.workspaceImages,
        accordionOpen: false,
        scanItem: datasetProducts.scanItem,
        scanName: datasetProducts.scanName,
      };
      searchableROIs[datasetId] = datasetProducts.searchableROIs;
      searchableQuants[datasetId] = datasetProducts.searchableQuants;
      searchableImages[datasetId] = datasetProducts.searchableImages;
    });

    let idReplacements: { [id: string]: string } = {};
    let replacedCount = 0;
    for (const oldScanId of automation.replaceScanIds) {
      if (!workspace.scanConfigurations[oldScanId]) {
        continue;
      }
      replacedCount++;

      if (productsByDataset[oldScanId]) {
        const replaced = await firstValueFrom(
          this._workspaceService.replaceScan(idReplacements, productsByDataset, searchableROIs, searchableQuants, searchableImages, oldScanId, scan.id)
        );
        idReplacements = replaced.idReplacements;
      } else {
        // Can't see the template scan's products, so just swap the scan itself
        idReplacements[oldScanId] = scan.id;
      }
    }

    if (replacedCount === 0) {
      throw new Error("None of the scans to replace are in the template workspace any more");
    }

    let newWorkspace = ScreenConfiguration.create(workspace);
    Object.entries(idReplacements).forEach(([oldId, newId]) => {
      if (newId === "remove") {
        newWorkspace = this._analysisLayoutService.removeIdFromScreenConfiguration(newWorkspace, oldId);
      } else if (newId !== "no-replace") {
        newWorkspace = this._analysisLayoutService.replaceIdInScreenConfiguration(newWorkspace, oldId, newId);
      }
    });

    newWorkspace.id = "";
    newWorkspace.snapshotParentId = "";
    newWorkspace.reviewerId = "";
    newWorkspace.reviewerExpirationDateUnixSec = 0;
    newWorkspace.name = `${automation.name} - ${scan.title}`;
    newWorkspace.description = `Generated by workspace automation "${automation.name}" for scan ${scan.title} (${scan.id})`;

    // New widget ids so the template's widget data is copied rather than shared
    newWorkspace.layouts.forEach(layout => {
      layout.widgets.forEach(widget => {
        widget.id = "";
        if (widget.data) {
          widget.data = WidgetData.create(JSON.parse(JSON.stringify(widget.data)));
          widget.data.id = "";
        }
      });
    });

    const resp = await firstValueFrom(this._dataService.sendScreenConfigurationWriteRequest(ScreenConfigurationWriteReq.create({ screenConfiguration: newWorkspace })));
    if (!resp.screenConfiguration) {
      throw new Error("Failed to create workspace");
    }
    return resp.screenConfiguration;
  }

  // Uploads files to the scan, replacing files from a previous run of this automation. Returns the new file ids
  private async uploadProducts(
    scanId: string,
    products: AutomationProduct[],
    previousFileIds: string[],
    onProgress: (done: number, total: number) => void
  ): Promise<string[]> {
    let existing: ScanFile[] = await firstValueFrom(this._scanFilesService.listFiles(scanId));

    // Remove what the last run of this automation attached
    for (const file of existing.filter(f => previousFileIds.includes(f.id))) {
      await firstValueFrom(this._scanFilesService.deleteFile(file.id)).catch(err => console.warn(`Failed to delete previous automation file ${file.name}`, err));
    }
    existing = existing.filter(f => !previousFileIds.includes(f.id));

    // Names only have to be unique within a folder
    const usedNames = new Set(existing.map(f => fileKey(f.folder, f.name)));
    const uploads = products.map(product => {
      const name = makeUniqueFileName(product.folder, product.name, usedNames);
      return { folder: product.folder, file: new File([product.data], name, { type: product.data.type || "application/octet-stream" }) };
    });

    // A few at a time, there can be a lot of chart images
    const fileIds: string[] = new Array(uploads.length).fill("");
    let next = 0;
    let done = 0;
    const worker = async () => {
      while (next < uploads.length) {
        const idx = next++;
        const uploaded = await firstValueFrom(
          this._scanFilesService.uploadFile(scanId, uploads[idx].file, uploads[idx].folder).pipe(filter(progress => !!progress.file))
        );
        fileIds[idx] = uploaded.file?.id || "";
        onProgress(++done, uploads.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, uploads.length) }, worker));

    return fileIds.filter(id => !!id);
  }
}

class RunStartError extends Error {}

function fileKey(folder: string, name: string): string {
  return `${folder}/${name}`.toLowerCase();
}

function makeUniqueFileName(folder: string, name: string, used: Set<string>): string {
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.substring(0, dot) : name;
  const ext = dot > 0 ? name.substring(dot) : "";

  let unique = name;
  for (let i = 2; used.has(fileKey(folder, unique)); i++) {
    unique = `${base} (${i})${ext}`;
  }
  used.add(fileKey(folder, unique));
  return unique;
}
