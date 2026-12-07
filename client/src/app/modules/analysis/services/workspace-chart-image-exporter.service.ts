import { EnvironmentInjector, Injectable } from "@angular/core";
import { from, Observable } from "rxjs";
import { WidgetLayoutConfiguration } from "src/app/generated-protos/screen-configuration";
import { AnalysisLayoutService } from "src/app/modules/pixlisecore/pixlisecore.module";
import { WidgetExportFile } from "src/app/modules/widget/components/widget-export-dialog/widget-export-model";
import { WIDGETS } from "src/app/modules/widget/models/widgets.model";
import { RenderCancelledError, sleep } from "src/app/modules/widget/services/offscreen-render.utils";
import { WidgetImageRendererService, WidgetRenderPhase } from "src/app/modules/widget/services/widget-image-renderer.service";
import { makeValidFileName } from "src/app/utils/utils";
import { EMU_PER_PIXEL, getPNGSize, PptxChartImage, PptxPlaceholder, PptxTemplate } from "src/app/modules/analysis/services/pptx-template";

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
    private _widgetImageRenderer: WidgetImageRendererService
  ) {}

  getExportableChartCount(): number {
    return this.getTargets().length;
  }

  getChartOptions(): WorkspaceChartOption[] {
    return this.getTargets().map(target => ({
      tag: target.tagKey,
      name: target.chartName,
      typeName: target.typeName,
      tabIndex: target.tabIndex,
      tabName: target.tabName,
    }));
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
      if (slideImages.size > 0) {
        const pptx = await template.fill(slideImages);
        const fileName = makeValidFileName((request.pptxFileName || "Slides").replace(/\.pptx$/i, "")) + ".pptx";
        result.pptxFiles.push({ fileName, data: pptx });
      } else if (template.placeholders.length === 0) {
        result.failed.push({ label: "PowerPoint template", reason: "No chart tags (eg 0-context-image-1) found in the template" });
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

function getSlideRenderSize(placeholder: PptxPlaceholder): { width: number; height: number } {
  const width = placeholder.width / EMU_PER_PIXEL;
  const height = placeholder.height / EMU_PER_PIXEL;
  const longest = Math.max(width, height);
  const scale = Math.min(Math.max(1, SLIDE_RENDER_MIN_PX / longest), SLIDE_RENDER_MAX_PX / longest);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}
