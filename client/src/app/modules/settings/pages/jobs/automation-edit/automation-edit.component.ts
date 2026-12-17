import { Component, EventEmitter, Input, OnChanges, OnInit, Output, SimpleChanges } from "@angular/core";
import { MatDialog } from "@angular/material/dialog";
import { Router } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { ScanInstrument, ScanItem } from "src/app/generated-protos/scan";
import { ScanListReq } from "src/app/generated-protos/scan-msgs";
import { ScreenConfiguration } from "src/app/generated-protos/screen-configuration";
import { ScreenConfigurationGetReq, ScreenConfigurationListReq } from "src/app/generated-protos/screen-configuration-msgs";
import { WorkspaceAutomation, WorkspaceAutomationRun, WorkspaceAutomationRun_Status } from "src/app/generated-protos/workspace-automation";

import { TabLinks } from "src/app/models/TabLinks";
import { getScanIdFromWorkspaceId } from "src/app/utils/utils";
import { AnalysisLayoutService, APICachedDataService, APIDataService, SnackbarService } from "src/app/modules/pixlisecore/pixlisecore.module";
import { AUTOMATION_INSTRUMENTS, WorkspaceAutomationService } from "src/app/modules/analysis/services/workspace-automation.service";
import { AUTOMATION_EXPORTS } from "src/app/modules/analysis/services/workspace-automation-exports";
import { UserOptionsService } from "src/app/modules/settings/services/user-options.service";
import { PickerItem } from "../picker-dropdown/picker-dropdown.component";
import {
  PptxTemplateDialogComponent,
  PptxTemplateDialogData,
  PptxTemplateDialogResponse,
} from "src/app/modules/analysis/components/analysis-sidepanel/tabs/export/pptx-template-dialog/pptx-template-dialog.component";

type TemplateScan = { id: string; name: string };

function isDefaultWorkspaceId(id: string): boolean {
  return id.includes("|") && !!getScanIdFromWorkspaceId(id);
}

@Component({
  selector: "automation-edit",
  standalone: false,
  templateUrl: "./automation-edit.component.html",
  styleUrls: ["./automation-edit.component.scss"],
})
export class AutomationEditComponent implements OnInit, OnChanges {
  @Input() automation: WorkspaceAutomation = WorkspaceAutomation.create();
  @Output() onSaved = new EventEmitter<WorkspaceAutomation>();
  @Output() onDeleted = new EventEmitter<string>();
  // Saved without leaving the editor (eg enabled toggled)
  @Output() onChanged = new EventEmitter<WorkspaceAutomation>();

  readonly instruments = AUTOMATION_INSTRUMENTS;
  readonly exports = AUTOMATION_EXPORTS;

  edit: WorkspaceAutomation = WorkspaceAutomation.create();
  workspaces: ScreenConfiguration[] = [];
  templateScans: TemplateScan[] = [];
  templateWorkspace: ScreenConfiguration | null = null;
  runs: WorkspaceAutomationRun[] = [];

  pendingTemplateFile: File | null = null;
  saving: boolean = false;
  loadingTemplate: boolean = false;

  private _scans: ScanItem[] = [];

  constructor(
    private _router: Router,
    private _dialog: MatDialog,
    private _dataService: APIDataService,
    private _cachedDataService: APICachedDataService,
    private _analysisLayoutService: AnalysisLayoutService,
    private _automationService: WorkspaceAutomationService,
    private _snackService: SnackbarService,
    private _userOptionsService: UserOptionsService
  ) {}

  ngOnInit(): void {
    this._cachedDataService.getScanList(ScanListReq.create({})).subscribe(resp => {
      this._scans = resp.scans;
      this.updateTemplateScans();
    });

    this._dataService.sendScreenConfigurationListRequest(ScreenConfigurationListReq.create({})).subscribe({
      next: resp => {
        this.workspaces = resp.screenConfigurations
          // Skip snapshots and users' unnamed per-scan default workspaces
          .filter(ws => !ws.snapshotParentId && !!ws.name && !isDefaultWorkspaceId(ws.id))
          .sort((a, b) => (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base" }));
      },
      error: err => this._snackService.openError("Failed to list workspaces", err),
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes["automation"]) {
      this.edit = WorkspaceAutomation.fromJSON(WorkspaceAutomation.toJSON(this.automation));
      this.pendingTemplateFile = null;
      this.loadTemplateWorkspace();
      this.loadRuns();
    }
  }

  get isNew(): boolean {
    return !this.edit.id;
  }

  get minScanDate(): string {
    if (!this.edit.minScanTimeUnixSec) {
      return "";
    }
    return new Date(this.edit.minScanTimeUnixSec * 1000).toISOString().substring(0, 10);
  }

  set minScanDate(value: string) {
    this.edit.minScanTimeUnixSec = value ? Math.floor(new Date(value + "T00:00:00Z").getTime() / 1000) : 0;
  }

  get templateName(): string {
    return this.pendingTemplateFile?.name || this.edit.pptxTemplateName || "";
  }

  get validationError(): string {
    if (!this.edit.name.trim()) {
      return "Enter a name";
    }
    if (!this.edit.templateWorkspaceId) {
      return "Select a template workspace";
    }
    if (this.edit.replaceScanIds.length === 0) {
      return "Select which scan(s) to replace with the incoming scan";
    }
    for (const exp of AUTOMATION_EXPORTS) {
      const error = exp.isEnabled(this.edit) ? exp.validate?.(this.edit, !!this.pendingTemplateFile) : "";
      if (error) {
        return error;
      }
    }
    return "";
  }

  onTemplateWorkspaceChanged(id: string): void {
    this.edit.templateWorkspaceId = id;
    this.edit.replaceScanIds = [];
    this.loadTemplateWorkspace();
  }

  // Enabling/disabling saves straight away, without saving any other edits in progress
  onToggleEnabled(enabled: boolean): void {
    this.edit.enabled = enabled;
    if (this.isNew) {
      return;
    }

    const toSave = WorkspaceAutomation.create({ ...this.automation, enabled });
    this._automationService.writeAutomation(toSave).subscribe({
      next: saved => {
        this.automation.enabled = saved.enabled;
        this._snackService.openSuccess(`${saved.enabled ? "Enabled" : "Disabled"} automation "${saved.name}"`);
        this.onChanged.emit(saved);
      },
      error: err => {
        this.edit.enabled = !enabled;
        this._snackService.openError("Failed to update automation", err);
      },
    });
  }

  get workspaceItems(): PickerItem[] {
    const myId = this._userOptionsService.userDetails.info?.id || "";
    const items = this.workspaces.map(ws => {
      const scanCount = Object.keys(ws.scanConfigurations || {}).length;
      const author = ws.owner?.creatorUser?.name || "Unknown";
      const modified = new Date(ws.modifiedUnixSec * 1000).toLocaleDateString();
      return {
        id: ws.id,
        label: ws.name,
        detail: `${scanCount} scan${scanCount === 1 ? "" : "s"}, modified ${modified}`,
        tooltip: [
          ws.name,
          `By ${author}`,
          ws.owner?.createdUnixSec ? `Created ${new Date(ws.owner.createdUnixSec * 1000).toLocaleDateString()}` : "",
          Object.keys(ws.scanConfigurations || {})
            .map(id => this.getScanName(id))
            .join(", "),
        ]
          .filter(line => !!line)
          .join("\n"),
        section: ws.owner?.creatorUser?.id === myId ? "My Workspaces" : "Shared With Me",
        sortValue: ws.modifiedUnixSec,
      };
    });
    // Mine first
    return items.sort((a, b) => (a.section === b.section ? 0 : a.section === "My Workspaces" ? -1 : 1));
  }

  get templateScanItems(): PickerItem[] {
    return this.templateScans.map(scan => ({ id: scan.id, label: scan.name }));
  }

  onReplaceScansChanged(ids: string[]): void {
    this.edit.replaceScanIds = ids;
  }

  onInstrumentsChanged(instruments: ScanInstrument[]): void {
    this.edit.instruments = instruments;
  }

  onChooseTemplate(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) {
      this.pendingTemplateFile = file;
      this.edit.exportPptx = true;
    }
  }

  // Opens the template editor using the template workspace's charts. The editor works off the active workspace, so we
  // temporarily make the template workspace active
  async onEditTemplate(): Promise<void> {
    if (!this.templateWorkspace) {
      this._snackService.openWarning("Select a template workspace first");
      return;
    }

    let file = this.pendingTemplateFile;
    try {
      if (!file && this.edit.pptxTemplateName) {
        file = await firstValueFrom(this._automationService.downloadTemplate(this.edit));
      }
    } catch (err) {
      this._snackService.openError("Failed to download template", err as string);
      return;
    }
    if (!file) {
      return;
    }

    const previous = this._analysisLayoutService.activeScreenConfiguration$.value;
    this._analysisLayoutService.activeScreenConfiguration$.next(this.templateWorkspace);

    this._dialog
      .open<PptxTemplateDialogComponent, PptxTemplateDialogData, PptxTemplateDialogResponse>(PptxTemplateDialogComponent, { data: { file } })
      .afterClosed()
      .subscribe(response => {
        this._analysisLayoutService.activeScreenConfiguration$.next(previous);
        if (response?.file) {
          this.pendingTemplateFile = response.file;
        }
      });
  }

  async onSave(): Promise<void> {
    if (this.validationError || this.saving) {
      return;
    }

    this.saving = true;
    try {
      let saved = await firstValueFrom(this._automationService.writeAutomation(this.edit));
      // Keep the id so a retry after a failed template upload updates rather than creating another automation
      this.edit.id = saved.id;
      this.edit.creatorUserId = saved.creatorUserId;
      if (this.pendingTemplateFile) {
        await firstValueFrom(this._automationService.uploadTemplate(saved.id, this.pendingTemplateFile, this.pendingTemplateFile.name));
        saved = WorkspaceAutomation.create({ ...saved, pptxTemplateName: this.pendingTemplateFile.name });
        this.pendingTemplateFile = null;
      }

      this._snackService.openSuccess(`Saved automation "${saved.name}"`);
      this.onSaved.emit(saved);
    } catch (err) {
      this._snackService.openError("Failed to save automation", err as string);
    } finally {
      this.saving = false;
    }
  }

  onDelete(): void {
    if (!this.edit.id || !confirm(`Delete automation "${this.edit.name}"? Workspaces and files it already generated are kept.`)) {
      return;
    }

    this._automationService.deleteAutomation(this.edit.id).subscribe({
      next: () => {
        this._snackService.openSuccess(`Deleted automation "${this.edit.name}"`);
        this.onDeleted.emit(this.edit.id);
      },
      error: err => this._snackService.openError("Failed to delete automation", err),
    });
  }

  getScanName(scanId: string): string {
    const scan = this._scans.find(s => s.id === scanId);
    if (!scan) {
      return scanId;
    }
    return scan.meta?.["Sol"] ? `Sol ${scan.meta["Sol"]}: ${scan.title}` : scan.title;
  }

  getRunStatus(run: WorkspaceAutomationRun): string {
    switch (WorkspaceAutomationService.getRunState(run)) {
      case "complete":
        return run.message ? "Complete (with warnings)" : "Complete";
      case "running":
        return "Generating";
      case "error":
        return "Error";
    }
    return "Abandoned";
  }

  isRunError(run: WorkspaceAutomationRun): boolean {
    return run.status === WorkspaceAutomationRun_Status.ERROR;
  }

  onOpenWorkspace(run: WorkspaceAutomationRun): void {
    if (run.workspaceId) {
      this._router.navigate([TabLinks.analysis], { queryParams: { id: run.workspaceId } });
    }
  }

  private loadTemplateWorkspace(): void {
    this.templateWorkspace = null;
    this.templateScans = [];
    if (!this.edit.templateWorkspaceId) {
      return;
    }

    this.loadingTemplate = true;
    const id = this.edit.templateWorkspaceId;
    this._dataService.sendScreenConfigurationGetRequest(ScreenConfigurationGetReq.create({ id })).subscribe({
      next: resp => {
        if (this.edit.templateWorkspaceId !== id) {
          return;
        }
        this.loadingTemplate = false;
        this.templateWorkspace = resp.screenConfiguration || null;
        this.updateTemplateScans();

        // Single scan workspaces are the common case, so pre-select it
        if (this.edit.replaceScanIds.length === 0 && this.templateScans.length === 1) {
          this.edit.replaceScanIds = [this.templateScans[0].id];
        }
      },
      error: err => {
        this.loadingTemplate = false;
        this._snackService.openError("Failed to load template workspace", err);
      },
    });
  }

  private updateTemplateScans(): void {
    const scanIds = Object.keys(this.templateWorkspace?.scanConfigurations || {});
    this.templateScans = scanIds.map(id => ({ id, name: this.getScanName(id) }));
  }

  private loadRuns(): void {
    this.runs = [];
    if (!this.edit.id) {
      return;
    }

    const id = this.edit.id;
    this._automationService.listRunsForAutomation(id).subscribe({
      next: runs => {
        if (this.edit.id === id) {
          this.runs = runs;
        }
      },
      error: err => this._snackService.openError("Failed to list automation runs", err),
    });
  }
}
