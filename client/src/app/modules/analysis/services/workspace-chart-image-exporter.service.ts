import { EnvironmentInjector, Injectable } from "@angular/core";
import { firstValueFrom, from, Observable } from "rxjs";
import { WidgetLayoutConfiguration } from "src/app/generated-protos/screen-configuration";
import { AnalysisLayoutService, APICachedDataService, DataSourceParams, DataUnit, WidgetDataService } from "src/app/modules/pixlisecore/pixlisecore.module";
import { QuantGetReq } from "src/app/generated-protos/quantification-retrieval-msgs";
import { PredefinedROIID } from "src/app/models/RegionOfInterest";
import { periodicTableDB } from "src/app/periodic-table/periodic-table-db";
import { ExpressionGetReq } from "src/app/generated-protos/expression-msgs";
import { ExpressionGroupGetReq } from "src/app/generated-protos/expression-group-msgs";
import { DataExpressionId } from "src/app/expression-language/expression-id";
import { getPredefinedExpression } from "src/app/expression-language/predefined-expressions";
import { WidgetExportFile } from "src/app/modules/widget/components/widget-export-dialog/widget-export-model";
import { WIDGETS } from "src/app/modules/widget/models/widgets.model";
import { RenderCancelledError, sleep } from "src/app/modules/widget/services/offscreen-render.utils";
import { WidgetImageRendererService, WidgetRenderPhase } from "src/app/modules/widget/services/widget-image-renderer.service";
import { makeValidFileName } from "src/app/utils/utils";
import { EMU_PER_PIXEL, getPNGSize, PptxChartImage, PptxPlaceholder, PptxTemplate, PptxTextMarker, parseChartTag } from "src/app/modules/analysis/services/pptx-template";

export type ChartImageExportProgress = {
  completed: number;
  total: number;
  percent: number;
  message: string;
};

export type WorkspaceChartExportRequest = {
  chartImages: boolean;
  pptxTemplate: Blob | null;
  pptxFileName?: string;
};

export type ChartImageExportResult = {
  files: WidgetExportFile[];
  pptxFiles: WidgetExportFile[];
  failed: { label: string; reason: string }[];
};

// A chart that can be placed in a PowerPoint template
export type WorkspaceChartOption = {
  tag: string;
  expressionCount: number;
  name: string;
  typeName: string;
  tabIndex: number;
  tabName: string;
};

type ChartTarget = {
  widget: WidgetLayoutConfiguration;
  chartName: string;
  typeName: string;
  tabIndex: number;
  tabName: string;
  folderName: string;
  fileName: string;
  label: string;
  tagKey: string;
};

type RenderJob = {
  widget: WidgetLayoutConfiguration;
  label: string;
  size?: { width: number; height: number };
  onRendered: (png: Blob) => Promise<void>;
};

export const WORKSPACE_TEXT_FIELDS = ["scanName", "sol", "target", "site", "workspaceName", "date"];
export const TAB_TEXT_FIELDS = ["tabName"];
export const CHART_TEXT_FIELDS = ["expression", "expressions", "chartName"];
const NUMBERED_EXPRESSION_FIELD = /^expression(\d+)$/i;

export const QUANT_COUNT_FIELD = "quantN";
const QUANT_STAT_FIELD = /^(mean|err)-(.+?)(-ppm)?$/i;

type QuantColumnStats = { count: number; mean: number; err: number };

const SLIDE_RENDER_MIN_PX = 500;
const SLIDE_RENDER_MAX_PX = 1500;

const PHASE_LABELS: Record<WidgetRenderPhase, string> = {
  creating: "Preparing",
  loading: "Loading data for",
  capturing: "Capturing",
};

function makeUniqueName(name: string, used: Set<string>): string {
  let unique = name;
  for (let i = 2; used.has(unique.toLowerCase()); i++) {
    unique = `${name} (${i})`;
  }
  used.add(unique.toLowerCase());
  return unique;
}

@Injectable({
  providedIn: "root",
})
export class WorkspaceChartImageExporterService {
  constructor(
    private _analysisLayoutService: AnalysisLayoutService,
    private _widgetImageRenderer: WidgetImageRendererService,
    private _cachedDataService: APICachedDataService,
    private _widgetDataService: WidgetDataService
  ) {}

  getExportableChartCount(): number {
    return this.getTargets().length;
  }

  getChartOptions(): WorkspaceChartOption[] {
    return this.getTargets().map(target => ({
      tag: target.tagKey,
      expressionCount: getChartExpressionIds(target.widget).length,
      name: target.chartName,
      typeName: target.typeName,
      tabIndex: target.tabIndex,
      tabName: target.tabName,
    }));
  }

  getTabOptions(): { tabIndex: number; tabName: string }[] {
    return this.getVisibleTabs().map((tabName, tabIndex) => ({ tabIndex, tabName }));
  }

  exportCharts(
    injector: EnvironmentInjector,
    request: WorkspaceChartExportRequest,
    onProgress: (progress: ChartImageExportProgress) => void,
    signal: AbortSignal
  ): Observable<ChartImageExportResult> {
    return from(this.runExport(injector, request, onProgress, signal));
  }

  private getTargets(): ChartTarget[] {
    const layouts = this._analysisLayoutService.activeScreenConfiguration$.value?.layouts || [];
    const targets: ChartTarget[] = [];
    const usedFolderNames = new Set<string>();
    let visibleTabIdx = -1;

    layouts.forEach((layout, layoutIdx) => {
      if (layout.hidden) {
        return;
      }
      visibleTabIdx++;

      const tabName = layout.tabName || `Tab ${layoutIdx + 1}`;
      const folderName = makeUniqueName(makeValidFileName(tabName), usedFolderNames);
      const usedFileNames = new Set<string>();
      const typeCounts = new Map<string, number>();

      layout.widgets.forEach(widget => {
        if (!this._widgetImageRenderer.isSupportedWidgetType(widget.type)) {
          return;
        }

        const count = (typeCounts.get(widget.type) || 0) + 1;
        typeCounts.set(widget.type, count);

        const typeName = WIDGETS[widget.type as keyof typeof WIDGETS]?.name || widget.type;
        const chartName = widget.data?.widgetName || `${typeName} ${count}`;
        const fileName = makeUniqueName(makeValidFileName(chartName), usedFileNames);

        targets.push({
          widget,
          chartName,
          typeName,
          tabIndex: visibleTabIdx,
          tabName,
          folderName,
          fileName,
          label: `${chartName} (${tabName})`,
          tagKey: `${visibleTabIdx}-${widget.type}-${count}`,
        });
      });
    });

    return targets;
  }

  private async runExport(
    injector: EnvironmentInjector,
    request: WorkspaceChartExportRequest,
    onProgress: (progress: ChartImageExportProgress) => void,
    signal: AbortSignal
  ): Promise<ChartImageExportResult> {
    const targets = this.getTargets();
    const result: ChartImageExportResult = { files: [], pptxFiles: [], failed: [] };
    const jobs: RenderJob[] = [];

    if (request.chartImages) {
      targets.forEach(target =>
        jobs.push({
          widget: target.widget,
          label: target.label,
          onRendered: async png => {
            result.files.push({ fileName: `${target.fileName}.png`, subFolder: target.folderName, data: png });
          },
        })
      );
    }

    let template: PptxTemplate | null = null;
    const slideImages = new Map<string, PptxChartImage>();
    if (request.pptxTemplate) {
      template = await PptxTemplate.load(request.pptxTemplate);
      jobs.push(...this.getSlideJobs(template.placeholders, targets, slideImages, result));
    }

    await this.runJobs(jobs, injector, onProgress, signal, result);

    if (template) {
      const textValues = await this.getTextValues(template.textMarkers, targets, result);
      if (slideImages.size > 0 || textValues.size > 0) {
        const pptx = await template.fill(slideImages, textValues);
        const fileName = makeValidFileName((request.pptxFileName || "Slides").replace(/\.pptx$/i, "")) + ".pptx";
        result.pptxFiles.push({ fileName, data: pptx });
      } else if (template.placeholders.length === 0 && template.textMarkers.length === 0) {
        result.failed.push({ label: "PowerPoint template", reason: "No chart tags (eg 0-context-image-1) or text fields (eg [scanName]) found in the template" });
      }
    }

    return result;
  }

  private getSlideJobs(placeholders: PptxPlaceholder[], targets: ChartTarget[], slideImages: Map<string, PptxChartImage>, result: ChartImageExportResult): RenderJob[] {
    const largestByTag = new Map<string, PptxPlaceholder>();
    for (const placeholder of placeholders) {
      const existing = largestByTag.get(placeholder.tag);
      if (!existing || placeholder.width * placeholder.height > existing.width * existing.height) {
        largestByTag.set(placeholder.tag, placeholder);
      }
    }

    const targetsByTag = new Map(targets.map(target => [target.tagKey, target]));
    const jobs: RenderJob[] = [];

    for (const placeholder of largestByTag.values()) {
      const target = targetsByTag.get(placeholder.tag);
      if (!target) {
        result.failed.push({ label: `Slide ${placeholder.slideNumber} "${placeholder.tag}"`, reason: this.describeMissingTarget(placeholder) });
        continue;
      }

      jobs.push({
        widget: target.widget,
        label: `${target.label} for slides`,
        size: getSlideRenderSize(placeholder),
        onRendered: async png => {
          const size = await getPNGSize(png);
          slideImages.set(placeholder.tag, { png, ...size });
        },
      });
    }

    return jobs;
  }

  async resolveTextField(tag: string | null, field: string, targets: ChartTarget[] = this.getTargets()): Promise<string> {
    const fieldKey = field.toLowerCase();
    if (!tag) {
      if (fieldKey === QUANT_COUNT_FIELD.toLowerCase() || QUANT_STAT_FIELD.test(fieldKey)) {
        return this.getQuantField(fieldKey);
      }
      const value = WORKSPACE_TEXT_FIELDS.some(f => f.toLowerCase() === fieldKey) ? this.getWorkspaceField(fieldKey) : null;
      if (value === null) {
        throw new Error(`Unknown field, expected one of: ${WORKSPACE_TEXT_FIELDS.join(", ")}, ${QUANT_COUNT_FIELD}, mean-<element>, err-<element>`);
      }
      return value;
    }

    if (/^\d+$/.test(tag)) {
      const tabName = this.getVisibleTabs()[parseInt(tag, 10)];
      if (tabName === undefined) {
        throw new Error(`No tab ${tag} (tabs are numbered from 0)`);
      }
      if (!TAB_TEXT_FIELDS.some(f => f.toLowerCase() === fieldKey)) {
        throw new Error(`Unknown field, expected one of: ${TAB_TEXT_FIELDS.join(", ")}`);
      }
      return tabName;
    }

    const parsed = parseChartTag(tag);
    if (!parsed) {
      throw new Error("Invalid chart identifier");
    }
    const target = targets.find(t => t.tagKey === parsed.tag);
    if (!target) {
      throw new Error(this.describeMissingTarget({ ...parsed, slotId: "", slideNumber: 0, x: 0, y: 0, width: 0, height: 0 }));
    }

    const value = await this.getChartField(target, fieldKey);
    if (value === null) {
      throw new Error(`Unknown field, expected one of: ${CHART_TEXT_FIELDS.join(", ")}, expression<N>`);
    }
    return value;
  }

  private async getTextValues(markers: PptxTextMarker[], targets: ChartTarget[], result: ChartImageExportResult): Promise<Map<string, string>> {
    const values = new Map<string, string>();
    const failed = new Set<string>();
    for (const marker of markers) {
      if (values.has(marker.key) || failed.has(marker.key)) {
        continue;
      }
      try {
        values.set(marker.key, await this.resolveTextField(marker.tag, marker.field, targets));
      } catch (err) {
        failed.add(marker.key);
        result.failed.push({
          label: `Slide ${marker.slideNumber} "${marker.tag || ""}[${marker.field}]"`,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return values;
  }

  private getWorkspaceField(field: string): string | null {
    const scanId = this._analysisLayoutService.defaultScanId;
    const scan = this._analysisLayoutService.getLoadedScan(scanId);
    switch (field) {
      case "scanname":
        return scan?.title || scanId;
      case "sol":
        return scan?.meta?.["Sol"] || "";
      case "target":
        return scan?.meta?.["Target"] || "";
      case "site":
        return scan?.meta?.["Site"] || "";
      case "workspacename":
        return this._analysisLayoutService.activeScreenConfiguration$.value?.name || "";
      case "date":
        return new Date().toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
    }
    return null;
  }

  // Quant columns available as "[mean-<column>]" fields, for the scan's current quantification
  async getQuantColumns(): Promise<string[]> {
    const quantId = this._analysisLayoutService.getQuantIdForScan(this._analysisLayoutService.defaultScanId);
    if (!quantId) {
      return [];
    }
    const resp = await firstValueFrom(this._cachedDataService.getQuant(QuantGetReq.create({ quantId, summaryOnly: true })));
    return resp.summary?.elements || [];
  }

  private async getQuantField(field: string): Promise<string> {
    const scanId = this._analysisLayoutService.defaultScanId;
    const quantId = this._analysisLayoutService.getQuantIdForScan(scanId);
    const columns = await this.getQuantColumns();
    if (!quantId || columns.length <= 0) {
      throw new Error("The scan has no quantification selected");
    }

    if (field === QUANT_COUNT_FIELD.toLowerCase()) {
      return String((await this.getQuantColumnStats(scanId, quantId, columns[0])).count);
    }

    const [, kind, name, ppm] = QUANT_STAT_FIELD.exec(field) || [];
    let mean = 0;
    let err = 0;
    if (name === "sum") {
      const all = await Promise.all(columns.map(column => this.getQuantColumnStats(scanId, quantId, column)));
      mean = all.reduce((sum, stats) => sum + stats.mean, 0);
      err = Math.sqrt(all.reduce((sum, stats) => sum + stats.err * stats.err, 0));
    } else {
      const { column, factor } = findQuantColumn(columns, name);
      const stats = await this.getQuantColumnStats(scanId, quantId, column);
      mean = stats.mean * factor;
      err = stats.err * factor;
    }

    const scale = ppm ? 10000 : 1;
    return kind === "mean" ? formatWithUncertainty(mean * scale, err * scale) : formatUncertainty(err * scale);
  }

  private async getQuantColumnStats(scanId: string, quantId: string, column: string): Promise<QuantColumnStats> {
    const roiId = PredefinedROIID.getAllPointsForScan(scanId);
    const query = (col: string) =>
      new DataSourceParams(scanId, DataExpressionId.makePredefinedQuantElementExpression(column, col), quantId, roiId, DataUnit.UNIT_DEFAULT);
    const resp = await firstValueFrom(this._widgetDataService.getData([query("%"), query("err")]));
    const failed = resp.queryResults.find(item => item.error);
    if (resp.error || failed) {
      throw new Error(`Failed to read ${column}: ${resp.error || failed?.error?.message}`);
    }

    const average = (idx: number) => {
      const values = (resp.queryResults[idx]?.values?.values || []).filter(v => !v.isUndefined);
      return { count: values.length, mean: values.length > 0 ? values.reduce((sum, v) => sum + v.value, 0) / values.length : 0 };
    };
    const value = average(0);
    return { count: value.count, mean: value.mean, err: average(1).mean };
  }

  private getVisibleTabs(): string[] {
    const layouts = this._analysisLayoutService.activeScreenConfiguration$.value?.layouts || [];
    return layouts.map((layout, idx) => (layout.hidden ? null : layout.tabName || `Tab ${idx + 1}`)).filter((name): name is string => name !== null);
  }

  private async getChartField(target: ChartTarget, field: string): Promise<string | null> {
    const numbered = NUMBERED_EXPRESSION_FIELD.exec(field);
    if (numbered) {
      const ids = getChartExpressionIds(target.widget);
      const idx = parseInt(numbered[1], 10) - 1;
      if (idx < 0 || idx >= ids.length) {
        throw new Error(`${target.chartName} has ${ids.length} expression${ids.length === 1 ? "" : "s"}`);
      }
      return this.getExpressionName(ids[idx]);
    }

    switch (field) {
      case "expression": {
        const ids = getChartExpressionIds(target.widget);
        return ids.length > 0 ? this.getExpressionName(ids[0]) : "";
      }
      case "expressions": {
        const names = await Promise.all(getChartExpressionIds(target.widget).map(id => this.getExpressionName(id)));
        return names.join(", ");
      }
      case "chartname":
        return target.chartName;
    }
    return null;
  }

  private async getExpressionName(id: string): Promise<string> {
    if (DataExpressionId.isExpressionGroupId(id)) {
      const resp = await firstValueFrom(this._cachedDataService.getExpressionGroup(ExpressionGroupGetReq.create({ id })));
      return resp.group?.name || id;
    }

    const predefined = getPredefinedExpression(id);
    if (predefined) {
      // Built-in quant expressions are labelled by their element/oxide alone, eg Na2O
      return DataExpressionId.getPredefinedQuantExpressionElement(id) || predefined.name;
    }

    const resp = await firstValueFrom(this._cachedDataService.getExpression(ExpressionGetReq.create({ id })));
    return resp.expression?.name || id;
  }

  private describeMissingTarget(placeholder: PptxPlaceholder): string {
    const widgetDef = WIDGETS[placeholder.widgetType as keyof typeof WIDGETS];
    if (!widgetDef) {
      return `Unknown chart type "${placeholder.widgetType}"`;
    }
    if (!this._widgetImageRenderer.isSupportedWidgetType(placeholder.widgetType)) {
      return `${widgetDef.name} charts can't be exported as images`;
    }
    return `No ${widgetDef.name} #${placeholder.count} on tab ${placeholder.tabIndex} (tabs are numbered from 0)`;
  }

  private async runJobs(
    jobs: RenderJob[],
    injector: EnvironmentInjector,
    onProgress: (progress: ChartImageExportProgress) => void,
    signal: AbortSignal,
    result: ChartImageExportResult
  ): Promise<void> {
    const total = jobs.length;

    const report = (completed: number, message: string) => {
      onProgress({
        completed,
        total,
        percent: total > 0 ? Math.round((completed / total) * 100) : 100,
        message,
      });
    };

    for (let i = 0; i < total; i++) {
      const job = jobs[i];
      const position = `${i + 1}/${total}`;

      try {
        const png = await this._widgetImageRenderer.renderToPNG(job.widget, {
          injector,
          signal,
          size: job.size,
          preferredResolution: job.size ? "high" : undefined,
          onPhase: phase => report(i, `${position}: ${PHASE_LABELS[phase]} ${job.label}`),
        });

        if (png) {
          await job.onRendered(png);
        } else {
          result.failed.push({
            label: job.label,
            reason: "Nothing was rendered",
          });
        }
      } catch (err) {
        if (err instanceof RenderCancelledError) {
          throw err;
        }
        console.error(`Failed to export chart image for ${job.label}`, err);
        result.failed.push({
          label: job.label,
          reason: err instanceof Error ? err.message : String(err),
        });
      }

      report(i + 1, `${position}: Finished ${job.label}`);

      await sleep(50);
    }
  }
}

function getChartExpressionIds(widget: WidgetLayoutConfiguration): string[] {
  const data = widget.data;
  if (!data) {
    return [];
  }
  if (data.contextImage) {
    return data.contextImage.mapLayers.filter(layer => layer.visible).map(layer => layer.expressionID);
  }
  return (data.ternary || data.binary || data.histogram || data.chord || data.variogram)?.expressionIDs || [];
}

function getSlideRenderSize(placeholder: PptxPlaceholder): { width: number; height: number } {
  const width = placeholder.width / EMU_PER_PIXEL;
  const height = placeholder.height / EMU_PER_PIXEL;
  const longest = Math.max(width, height);
  const scale = Math.min(Math.max(1, SLIDE_RENDER_MIN_PX / longest), SLIDE_RENDER_MAX_PX / longest);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

function findQuantColumn(columns: string[], name: string): { column: string; factor: number } {
  const exact = columns.find(column => column.toLowerCase() === name);
  if (exact) {
    return { column: exact, factor: 1 };
  }
  for (const column of columns) {
    const match = /^([A-Z][a-z]?)(\d*)/.exec(column);
    if (match && match[1].toLowerCase() === name) {
      const columnMass = periodicTableDB.getMolecularMass(column);
      const elementMass = periodicTableDB.getMolecularMass(match[1]) * (parseInt(match[2], 10) || 1);
      if (columnMass > 0 && elementMass > 0) {
        return { column, factor: elementMass / columnMass };
      }
    }
  }
  throw new Error(`No ${name} in the quantification, it has: ${columns.join(", ")}`);
}

// Uncertainty to 2 sig figs, but no more than 2 decimal places
function uncertaintyDecimals(err: number): number {
  if (!(err > 0)) {
    return 2;
  }
  return Math.min(2, 1 - Math.floor(Math.log10(err)));
}

function roundTo(value: number, decimals: number): string {
  if (decimals >= 0) {
    return value.toFixed(decimals);
  }
  const step = Math.pow(10, -decimals);
  return String(Math.round(value / step) * step);
}

function formatUncertainty(err: number): string {
  return roundTo(err, uncertaintyDecimals(err));
}

function formatWithUncertainty(value: number, err: number): string {
  return roundTo(value, uncertaintyDecimals(err));
}
