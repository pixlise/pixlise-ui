import { Component, EnvironmentInjector, HostListener, OnDestroy, OnInit } from "@angular/core";
import { AnalysisLayoutService, APIDataService } from "../../../pixlisecore/pixlisecore.module";
import { FullScreenLayout, ScreenConfiguration, WidgetLayoutConfiguration } from "src/app/generated-protos/screen-configuration";
import { createDefaultScreenConfiguration, selectDefaultScreenConfigurationForScan } from "../../models/screen-configuration.model";
import { combineLatest, distinctUntilChanged, map, of, Subscription, switchMap } from "rxjs";
import { UsersService } from "src/app/modules/pixlisecore/pixlisecore.module";
import { ActivatedRoute, Router } from "@angular/router";
import { AUTOMATIONS_QUERY_PARAM } from "src/app/modules/analysis/services/workspace-automation.service";
import { WorkspaceAutomationRunnerService } from "src/app/modules/analysis/services/workspace-automation-runner.service";
import { ScanListReq, ScanListResp } from "src/app/generated-protos/scan-msgs";


export type ScreenConfigurationCSS = {
  templateColumns: string;
  templateRows: string;
};

@Component({
  standalone: false,
  selector: "app-analysis-page",
  templateUrl: "./analysis-page.component.html",
  styleUrls: ["./analysis-page.component.scss"],
})
export class AnalysisPageComponent implements OnInit, OnDestroy {
  private _subs: Subscription = new Subscription();
  private _keyPresses = new Set<string>();
  private _onBeforePrintBound = this.onBeforePrint.bind(this);
  private _onAfterPrintBound = this.onAfterPrint.bind(this);

  computedLayouts: ScreenConfigurationCSS[] = [];
  loadedScreenConfiguration: ScreenConfiguration | null = null;

  activeLayout: FullScreenLayout | null = null;
  activeLayoutIndex: number = 0;

  soloViewWidgetId: string | null = null;
  soloViewWidget: WidgetLayoutConfiguration | null = null;

  activeMagicLink: string | null = null;

  constructor(
    private _analysisLayoutService: AnalysisLayoutService,
    private _usersService: UsersService,
    private _dataService: APIDataService,
    private _route: ActivatedRoute,
    private _router: Router,
    private _injector: EnvironmentInjector,
    private _automationRunner: WorkspaceAutomationRunnerService
  ) {}

  decodeUrlSafeBase64 = (input: string): string => {
    const base64 = input.replace(/-/g, "+").replace(/_/g, "/");
    const padding = base64.length % 4 === 0 ? "" : "=".repeat(4 - (base64.length % 4));
    return atob(base64 + padding);
  };

  ngOnInit(): void {
    this._subs.add(
      combineLatest([
        this._analysisLayoutService.activeScreenConfiguration$.pipe(distinctUntilChanged()),
        this._analysisLayoutService.activeScreenConfigurationId$.pipe(distinctUntilChanged()),
        this._analysisLayoutService.soloViewWidgetId$.pipe(distinctUntilChanged()),
        this._route.queryParams.pipe(
          map(params => parseInt(params?.["tab"] || "0")),
          distinctUntilChanged()
        ),
        this._route.queryParams.pipe(
          map(params => String(params?.["ml"] || "")),
          distinctUntilChanged()
        ),
        this._route.queryParams.pipe(
          map(params => String(params?.["scan_id"] || "")),
          distinctUntilChanged()
        ),
      ])
        .pipe(
          switchMap(([screen, id, soloViewWidgetId, tabNumber, magicLink, scanIdQueryParam]) => {
            if (magicLink && magicLink !== this.activeMagicLink) {
              this.activeMagicLink = magicLink;
              this._analysisLayoutService.loginWithMagicLink(magicLink);
            } else if (!screen || !id || screen.id !== id) {
              // At this point, if we have a scan that has NO spectra, only images, we show the auscope-style default configuration
              if (scanIdQueryParam && scanIdQueryParam.length > 0) {
                // Check what kind of scan we have loaded as the first scan, and if it's a non-XRF scan use a different layout - otherwise go all defaults
                for (const scan of this._analysisLayoutService.availableScans$.value) {
                  if (scan.id == scanIdQueryParam) {
                    this.loadedScreenConfiguration = selectDefaultScreenConfigurationForScan(scan);
                    return of(null);
                  }
                }

                // At this point, we may have a stale list of scans or something, try to get it directly from the server
                // so we don't create the wrong screen config
                return this._dataService.sendScanListRequest(ScanListReq.create({
                  searchFilters: { scanId: scanIdQueryParam },
                })).pipe(
                  map((resp: ScanListResp) => {
                    if (resp.scans.length == 1) {
                      this.loadedScreenConfiguration = selectDefaultScreenConfigurationForScan(resp.scans[0]);
                    } else {
                      // Not found, so use the default for PIXL here
                      this.loadedScreenConfiguration = createDefaultScreenConfiguration();
                    }
                    return null;
                  })
                );
              }

              // At this point we don't know what's coming, so go with the default for PIXL
              this.loadedScreenConfiguration = createDefaultScreenConfiguration();
              return of(null);
            }

            this.loadedScreenConfiguration = screen;
            this.computeLayouts();
            this.soloViewWidgetId = soloViewWidgetId;

            if (soloViewWidgetId) {
              let widget = (screen?.layouts || []).map(layout => layout.widgets.find(widget => widget.id === soloViewWidgetId)).find(widget => widget !== undefined);
              this.soloViewWidget = widget || null;
              this._analysisLayoutService.delayNotifyCanvasResize(500);
            } else {
              this.soloViewWidget = null;
            }

            this.activeLayoutIndex = !isNaN(tabNumber) ? tabNumber : 0;
            if (screen && screen.layouts.length > this.activeLayoutIndex) {
              this.activeLayout = screen.layouts[this.activeLayoutIndex];
            }

            return of(null);
          })
        )
        .subscribe()
    );

    this._usersService.searchUsers("");

    // Opened to generate automated workspaces for a scan (see dataset page Open)
    this._subs.add(
      this._route.queryParams.subscribe(params => {
        const automationIds = String(params?.[AUTOMATIONS_QUERY_PARAM] || "")
          .split(",")
          .filter(id => id.length > 0);
        const scanId = String(params?.["scan_id"] || "");
        if (automationIds.length > 0 && scanId) {
          this._router.navigate([], { relativeTo: this._route, queryParams: { [AUTOMATIONS_QUERY_PARAM]: null }, queryParamsHandling: "merge", replaceUrl: true });
          this._automationRunner.run(scanId, automationIds, this._injector);
        }
      })
    );

    window.addEventListener("beforeprint", this._onBeforePrintBound);
    window.addEventListener("afterprint", this._onAfterPrintBound);
  }

  ngOnDestroy(): void {
    this._subs.unsubscribe();
    window.removeEventListener("beforeprint", this._onBeforePrintBound);
    window.removeEventListener("afterprint", this._onAfterPrintBound);
  }

  onBeforePrint(): void {
    (window as any).__isPrintMode = true;
    document.body.classList.add("print-mode");

    this._analysisLayoutService.notifyWindowResize();
    this._analysisLayoutService.delayNotifyCanvasResize(50);
  }

  onAfterPrint(): void {
    (window as any).__isPrintMode = false;
    document.body.classList.remove("print-mode");

    this._analysisLayoutService.notifyWindowResize();
    this._analysisLayoutService.delayNotifyCanvasResize(50);
  }

  trackByWidgetId(index: number, widget: WidgetLayoutConfiguration): string {
    return widget.id;
  }

  trackByLayoutId(index: number, layout: FullScreenLayout): string {
    return `${index}-${this.loadedScreenConfiguration?.id}`;
  }

  computeLayouts() {
    if (!this.loadedScreenConfiguration) {
      this.loadedScreenConfiguration = createDefaultScreenConfiguration();
    }

    let newLayout = this.loadedScreenConfiguration.layouts.map(layout => {
      let templateRows = layout.rows.map(row => `${row.height}fr`).join(" ");
      let templateColumns = layout.columns.map(column => `${column.width}fr`).join(" ");
      return { templateColumns, templateRows };
    });

    // Only update layout if there's a difference
    if (
      newLayout.length !== this.computedLayouts.length ||
      newLayout.some(
        (layout, i) => layout.templateColumns !== this.computedLayouts[i].templateColumns || layout.templateRows !== this.computedLayouts[i].templateRows
      )
    ) {
      this.computedLayouts = newLayout;
    }

    if (this.loadedScreenConfiguration.layouts.length > this.activeLayoutIndex) {
      this.activeLayout = this.loadedScreenConfiguration.layouts[this.activeLayoutIndex];
    } else {
      console.log("Active layout index is out of bounds, ", this.activeLayoutIndex, this.loadedScreenConfiguration.layouts);
      this.activeLayout = null;
    }
  }

  @HostListener("window:keydown", ["$event"])
  onKeydown(event: KeyboardEvent): void {
    let cmdOrCtrl = this._analysisLayoutService.isWindows ? "Control" : "Meta";
    let bOrAltB = this._analysisLayoutService.isFirefox ? "∫" : "b";

    this._keyPresses.add(event.key);
    if (this._keyPresses.has(cmdOrCtrl) && this._keyPresses.has(bOrAltB)) {
      if (event.key === cmdOrCtrl) {
        this._keyPresses.delete(cmdOrCtrl);
        this._keyPresses.delete(bOrAltB);
      }
      this._keyPresses.delete(event.key);

      this._analysisLayoutService.toggleSidePanel();
    }
  }

  @HostListener("window:keyup", ["$event"])
  onKeyup(event: KeyboardEvent): void {
    this._keyPresses.delete(event.key);
  }

  @HostListener("window:blur")
  onWindowBlur(): void {
    this._keyPresses.clear();
  }

  @HostListener("window:resize", [])
  onResize() {
    // Window resized, notify all canvases
    this._analysisLayoutService.notifyWindowResize();
  }
}
