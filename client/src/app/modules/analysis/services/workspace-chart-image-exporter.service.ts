import { EnvironmentInjector, Injectable } from "@angular/core";
import { from, Observable } from "rxjs";
import { WidgetLayoutConfiguration } from "src/app/generated-protos/screen-configuration";
import { AnalysisLayoutService } from "src/app/modules/pixlisecore/pixlisecore.module";
import { WidgetExportFile } from "src/app/modules/widget/components/widget-export-dialog/widget-export-model";
import { WIDGETS } from "src/app/modules/widget/models/widgets.model";
import { RenderCancelledError, sleep } from "src/app/modules/widget/services/offscreen-render.utils";
import { WidgetImageRendererService, WidgetRenderPhase } from "src/app/modules/widget/services/widget-image-renderer.service";
import { makeValidFileName } from "src/app/utils/utils";

export type ChartImageExportProgress = {
  completed: number;
  total: number;
  percent: number;
  message: string;
};

export type ChartImageExportResult = {
  files: WidgetExportFile[];
  failed: { label: string; reason: string }[];
};

type ChartTarget = {
  widget: WidgetLayoutConfiguration;
  folderName: string;
  fileName: string;
  label: string;
};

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

  exportAllCharts(injector: EnvironmentInjector, onProgress: (progress: ChartImageExportProgress) => void, signal: AbortSignal): Observable<ChartImageExportResult> {
    return from(this.runExport(injector, onProgress, signal));
  }

  private getTargets(): ChartTarget[] {
    const layouts = this._analysisLayoutService.activeScreenConfiguration$.value?.layouts || [];
    const targets: ChartTarget[] = [];
    const usedFolderNames = new Set<string>();

    layouts.forEach((layout, layoutIdx) => {
      if (layout.hidden) {
        return;
      }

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
          folderName,
          fileName,
          label: `${chartName} (${tabName})`,
        });
      });
    });

    return targets;
  }

  private async runExport(
    injector: EnvironmentInjector,
    onProgress: (progress: ChartImageExportProgress) => void,
    signal: AbortSignal
  ): Promise<ChartImageExportResult> {
    const targets = this.getTargets();
    const total = targets.length;
    const result: ChartImageExportResult = { files: [], failed: [] };

    const report = (completed: number, message: string) => {
      onProgress({
        completed,
        total,
        percent: total > 0 ? Math.round((completed / total) * 100) : 100,
        message,
      });
    };

    for (let i = 0; i < total; i++) {
      const target = targets[i];
      const position = `${i + 1}/${total}`;

      try {
        const png = await this._widgetImageRenderer.renderToPNG(target.widget, {
          injector,
          signal,
          onPhase: phase => report(i, `${position}: ${PHASE_LABELS[phase]} ${target.label}`),
        });

        if (png) {
          result.files.push({
            fileName: `${target.fileName}.png`,
            subFolder: target.folderName,
            data: png,
          });
        } else {
          result.failed.push({
            label: target.label,
            reason: "Nothing was rendered",
          });
        }
      } catch (err) {
        if (err instanceof RenderCancelledError) {
          throw err;
        }
        console.error(`Failed to export chart image for ${target.label}`, err);
        result.failed.push({
          label: target.label,
          reason: err instanceof Error ? err.message : String(err),
        });
      }

      report(i + 1, `${position}: Finished ${target.label}`);

      await sleep(50);
    }

    return result;
  }
}
