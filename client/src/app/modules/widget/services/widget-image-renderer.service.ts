import { ApplicationRef, ComponentRef, createComponent, EnvironmentInjector, Injectable } from "@angular/core";
import { firstValueFrom } from "rxjs";
import { WidgetLayoutConfiguration } from "src/app/generated-protos/screen-configuration";
import { TransientCacheTracker } from "src/app/modules/pixlisecore/models/transient-cache";
import { ContextImageDataService } from "src/app/modules/pixlisecore/services/context-image-data.service";
import { MemoisationService } from "src/app/modules/pixlisecore/services/memoisation.service";
import { WidgetComponent } from "src/app/modules/widget/components/widget/widget.component";
import {
  EXPORT_PREVIEW_ID_PREFIX,
  WidgetExportData,
  WidgetExportDialogData,
  WidgetExportOption,
  WidgetExportRequest,
} from "src/app/modules/widget/components/widget-export-dialog/widget-export-model";
import { canvasToPNGBlob, releaseAllCanvasMemory, sleep, waitFor, waitForSettled, waitForStableCanvas } from "src/app/modules/widget/services/offscreen-render.utils";

export type WidgetRenderPhase = "creating" | "loading" | "capturing";

export type WidgetImageRenderOptions = {
  injector: EnvironmentInjector;
  signal?: AbortSignal;
  onPhase?: (phase: WidgetRenderPhase) => void;
  preferTransparentBackground?: boolean;
  size?: { width: number; height: number };
  preferredResolution?: string;
};

const UNSUPPORTED_WIDGET_TYPES = new Set(["quant-table", "text-view", "parallel-coordinates-plot", "scan-3d-view", "context-image2"]);

const INSTANCE_TIMEOUT_MS = 30 * 1000;
const LOAD_TIMEOUT_MS = 10 * 60 * 1000;
const LOAD_SETTLE_MS = 750;
const DRAW_TIMEOUT_MS = 15 * 1000;

const DEFAULT_SIZE = { width: 500, height: 500 };
const ASPECT_RATIO_SIZES: Record<string, { width: number; height: number }> = {
  square: DEFAULT_SIZE,
  "4:3": { width: 666.67, height: 500 },
  "16:9": { width: 700, height: 393.75 },
};

/* eslint-disable @typescript-eslint/no-explicit-any */
@Injectable({
  providedIn: "root",
})
export class WidgetImageRendererService {
  constructor(
    private _appRef: ApplicationRef,
    private _memoisationService: MemoisationService,
    private _contextImageDataService: ContextImageDataService
  ) {}

  isSupportedWidgetType(widgetType: string): boolean {
    return !UNSUPPORTED_WIDGET_TYPES.has(widgetType);
  }

  async renderToPNG(widget: WidgetLayoutConfiguration, options: WidgetImageRenderOptions): Promise<Blob | null> {
    if (!this.isSupportedWidgetType(widget.type)) {
      throw new Error(`Widget type ${widget.type} does not support image rendering`);
    }

    const cacheTracker = new TransientCacheTracker([this._memoisationService, this._contextImageDataService]);
    const host = this.createOffscreenHost(options.size);
    let ref: ComponentRef<WidgetComponent> | null = null;

    try {
      options.onPhase?.("creating");
      ref = this.mountWidget(widget, host, options.injector);
      const widgetComp = ref.instance;
      const instance = await waitFor(() => widgetComp.currentWidgetInstance, INSTANCE_TIMEOUT_MS, "Timed out creating widget", options.signal);

      const exportConfig: WidgetExportDialogData | null = instance.getExportOptions ? instance.getExportOptions() : null;
      const exportOptions = exportConfig?.options || [];
      const chartOptions = exportConfig?.chartOptions || [];
      if (options.preferTransparentBackground ?? true) {
        this.selectTransparentBackground(exportOptions);
      }
      if (options.preferredResolution) {
        this.selectResolution(exportOptions, options.preferredResolution);
      }

      if (exportConfig?.showPreview) {
        this.setHostSize(host, options.size || this.getPreviewSize(exportOptions));
        instance.updateExportOptions?.(exportOptions, chartOptions);
      }

      options.onPhase?.("loading");
      await sleep(500); // Give the widget a chance to start loading before we check if it has finished
      await waitForSettled(
        () => !instance._isWidgetDataLoading || instance._isWidgetDataError,
        LOAD_SETTLE_MS,
        LOAD_TIMEOUT_MS,
        "Timed out waiting for chart data to load",
        options.signal
      );

      if (instance._isWidgetDataError) {
        throw new Error(instance._widgetDataErrorMessage || "Widget failed to load data");
      }

      options.onPhase?.("capturing");

      // Widgets without an interactive preview but with a "plot image" data product generate their own PNG
      const plotImageProduct = exportConfig?.dataProducts?.find(prod => prod.id === "plotImage");
      if (exportConfig && !exportConfig.showPreview && plotImageProduct && instance.onExport) {
        return await this.captureFromPlotImageProduct(instance, exportConfig, plotImageProduct);
      }

      // Re-apply now data is loaded (some widgets recalculate their model on this)
      if (exportConfig?.showPreview) {
        instance.updateExportOptions?.(exportOptions, chartOptions);
      }

      const canvas = await waitFor(() => host.querySelector("canvas"), DRAW_TIMEOUT_MS, "No canvas found", options.signal);
      await waitForStableCanvas(canvas, DRAW_TIMEOUT_MS, options.signal);
      return await canvasToPNGBlob(canvas);
    } finally {
      releaseAllCanvasMemory(host);
      if (ref) {
        this._appRef.detachView(ref.hostView);
        ref.destroy();
      }
      host.remove();
      cacheTracker.release();
    }
  }

  private createOffscreenHost(size: { width: number; height: number } = DEFAULT_SIZE): HTMLElement {
    const host = document.createElement("div");
    host.setAttribute("aria-hidden", "true");
    // Must be laid out (not display:none) so canvases get a real size, but kept out of view and interaction
    host.style.cssText = "position:fixed;left:-100000px;top:0;pointer-events:none;opacity:0;z-index:-1;";
    this.setHostSize(host, size);
    document.body.appendChild(host);
    return host;
  }

  private setHostSize(host: HTMLElement, size: { width: number; height: number }): void {
    host.style.width = `${size.width}px`;
    host.style.height = `${size.height}px`;
  }

  private getPreviewSize(exportOptions: WidgetExportOption[]): {
    width: number;
    height: number;
  } {
    const aspectRatio = exportOptions.find(opt => opt.id === "aspectRatio")?.selectedOption || "";
    return ASPECT_RATIO_SIZES[aspectRatio] || DEFAULT_SIZE;
  }

  private selectTransparentBackground(exportOptions: WidgetExportOption[]): void {
    const background = exportOptions.find(opt => opt.id === "background");
    if (background?.dropdownOptions?.some(opt => opt.id === "transparent")) {
      background.selectedOption = "transparent";
    }
  }

  private selectResolution(exportOptions: WidgetExportOption[], resolution: string): void {
    const resolutionOption = exportOptions.find(opt => opt.id === "resolution");
    if (resolutionOption?.dropdownOptions?.some(opt => opt.id === resolution)) {
      resolutionOption.selectedOption = resolution;
    }
  }

  private mountWidget(widget: WidgetLayoutConfiguration, host: HTMLElement, injector: EnvironmentInjector): ComponentRef<WidgetComponent> {
    const clonedWidget = JSON.parse(JSON.stringify(widget)) as WidgetLayoutConfiguration;
    clonedWidget.id = EXPORT_PREVIEW_ID_PREFIX + clonedWidget.id;
    if (clonedWidget.data) {
      clonedWidget.data.id = clonedWidget.id;
    }

    const widgetElem = document.createElement("widget");
    widgetElem.style.cssText = "display:block;width:100%;height:100%;";
    host.appendChild(widgetElem);

    const ref = createComponent(WidgetComponent, {
      environmentInjector: injector,
      hostElement: widgetElem,
    });
    ref.setInput("exportMode", true);
    ref.setInput("widgetLayoutConfig", clonedWidget);
    ref.setInput("initWidget", clonedWidget.type);
    this._appRef.attachView(ref.hostView);
    ref.changeDetectorRef.detectChanges();
    return ref;
  }

  private async captureFromPlotImageProduct(instance: any, exportConfig: WidgetExportDialogData, plotImageProduct: WidgetExportOption): Promise<Blob | null> {
    const request: WidgetExportRequest = { options: {}, dataProducts: {} };
    exportConfig.options.forEach(opt => (request.options[opt.id] = opt));
    (exportConfig.dataProducts || []).forEach(
      prod =>
        (request.dataProducts[prod.id] = {
          ...prod,
          selected: prod.id === plotImageProduct.id,
        })
    );

    const result: WidgetExportData = await firstValueFrom(instance.onExport(request));
    const base64 = result?.images?.[0]?.data;
    if (!base64) {
      return null;
    }

    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    return new Blob([bytes], { type: "image/png" });
  }
}
