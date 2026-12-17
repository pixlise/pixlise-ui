import { HttpClient, HttpHeaders, HttpParams } from "@angular/common/http";
import { Injectable } from "@angular/core";
import { map, Observable, of, switchMap } from "rxjs";

import { ScanInstrument, ScanItem } from "src/app/generated-protos/scan";
import { WorkspaceAutomation, WorkspaceAutomationRun, WorkspaceAutomationRun_Status } from "src/app/generated-protos/workspace-automation";
import {
  WorkspaceAutomationDeleteReq,
  WorkspaceAutomationListReq,
  WorkspaceAutomationRunListReq,
  WorkspaceAutomationRunWriteReq,
  WorkspaceAutomationWriteReq,
} from "src/app/generated-protos/workspace-automation-msgs";
import { APIDataService } from "src/app/modules/pixlisecore/services/apidata.service";
import { APIPaths } from "src/app/utils/api-helpers";

// Matches the API: a run "running" for longer than this is assumed abandoned (eg browser closed)
const RUN_STALE_SEC = 2 * 60 * 60;

export type WorkspaceAutomationState = "not-generated" | "running" | "complete" | "error";

export type ScanWorkspaceAutomation = {
  automation: WorkspaceAutomation;
  run: WorkspaceAutomationRun | null;
  state: WorkspaceAutomationState;
};

export const AUTOMATION_INSTRUMENTS: { value: ScanInstrument; label: string }[] = [
  { value: ScanInstrument.PIXL_FM, label: "PIXL FM" },
  { value: ScanInstrument.PIXL_EM, label: "PIXL EM" },
  { value: ScanInstrument.JPL_BREADBOARD, label: "JPL Breadboard" },
  { value: ScanInstrument.SBU_BREADBOARD, label: "SBU Breadboard" },
  { value: ScanInstrument.GENERIC_XRF, label: "Generic XRF" },
  { value: ScanInstrument.GENERIC_WDS, label: "Generic WDS" },
  { value: ScanInstrument.GENERIC_SEM, label: "Generic SEM" },
];

// Query param used to tell the analysis page to generate automated workspaces for the scan being opened
export const AUTOMATIONS_QUERY_PARAM = "automations";

@Injectable({
  providedIn: "root",
})
export class WorkspaceAutomationService {
  constructor(
    private _http: HttpClient,
    private _dataService: APIDataService
  ) {}

  listAutomations(): Observable<WorkspaceAutomation[]> {
    return this._dataService.sendWorkspaceAutomationListRequest(WorkspaceAutomationListReq.create({})).pipe(map(resp => resp.automations));
  }

  writeAutomation(automation: WorkspaceAutomation): Observable<WorkspaceAutomation> {
    return this._dataService.sendWorkspaceAutomationWriteRequest(WorkspaceAutomationWriteReq.create({ automation })).pipe(
      map(resp => {
        if (!resp.automation) {
          throw new Error("No automation returned");
        }
        return resp.automation;
      })
    );
  }

  deleteAutomation(id: string): Observable<void> {
    return this._dataService.sendWorkspaceAutomationDeleteRequest(WorkspaceAutomationDeleteReq.create({ id })).pipe(map(() => undefined));
  }

  listRunsForScan(scanId: string): Observable<WorkspaceAutomationRun[]> {
    return this._dataService.sendWorkspaceAutomationRunListRequest(WorkspaceAutomationRunListReq.create({ scanId })).pipe(map(resp => resp.runs));
  }

  listRunsForAutomation(automationId: string): Observable<WorkspaceAutomationRun[]> {
    return this._dataService.sendWorkspaceAutomationRunListRequest(WorkspaceAutomationRunListReq.create({ automationId })).pipe(map(resp => resp.runs));
  }

  writeRun(req: Partial<WorkspaceAutomationRunWriteReq> & { automationId: string; scanId: string; status: WorkspaceAutomationRun_Status }): Observable<WorkspaceAutomationRun> {
    return this._dataService.sendWorkspaceAutomationRunWriteRequest(WorkspaceAutomationRunWriteReq.create(req)).pipe(
      map(resp => {
        if (!resp.run) {
          throw new Error("No run returned");
        }
        return resp.run;
      })
    );
  }

  uploadTemplate(automationId: string, file: Blob, fileName: string): Observable<void> {
    const options = {
      headers: new HttpHeaders({ "Content-Type": file.type || "application/octet-stream" }),
      params: new HttpParams().set("id", automationId).set("filename", fileName),
    };
    return this._http.put(APIPaths.getWithHost(APIPaths.api_workspaceautomationtemplate), file, options).pipe(map(() => undefined));
  }

  downloadTemplate(automation: WorkspaceAutomation): Observable<File> {
    const url = APIPaths.getWithHost(`${APIPaths.api_workspaceautomationtemplatedownload}${encodeURIComponent(automation.id)}`);
    return this._http
      .get(url, { responseType: "arraybuffer" })
      .pipe(
        map(
          data =>
            new File([data], automation.pptxTemplateName || "template.pptx", {
              type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            })
        )
      );
  }

  // Does this automation want to run for the given scan?
  static appliesToScan(automation: WorkspaceAutomation, scan: ScanItem): boolean {
    if (!automation.enabled) {
      return false;
    }

    // Never replace a scan in its own template
    if (automation.replaceScanIds.includes(scan.id)) {
      return false;
    }

    if (automation.instruments.length > 0 && !automation.instruments.includes(scan.instrument)) {
      return false;
    }

    if (automation.minScanTimeUnixSec > 0 && (scan.timestampUnixSec || 0) < automation.minScanTimeUnixSec) {
      return false;
    }

    const titleFilter = automation.scanTitleFilter.trim().toLowerCase();
    if (titleFilter && !(scan.title || "").toLowerCase().includes(titleFilter)) {
      return false;
    }

    return true;
  }

  static getRunState(run: WorkspaceAutomationRun | null): WorkspaceAutomationState {
    if (!run) {
      return "not-generated";
    }

    switch (run.status) {
      case WorkspaceAutomationRun_Status.COMPLETE:
        return "complete";
      case WorkspaceAutomationRun_Status.ERROR:
        return "error";
      case WorkspaceAutomationRun_Status.RUNNING:
        return Date.now() / 1000 - run.startedUnixSec < RUN_STALE_SEC ? "running" : "not-generated";
    }
    return "not-generated";
  }

  // Lists the automations that apply to this scan along with what's been generated for it
  getAutomationsForScan(scan: ScanItem): Observable<ScanWorkspaceAutomation[]> {
    return this.listAutomations().pipe(
      map(automations => automations.filter(automation => WorkspaceAutomationService.appliesToScan(automation, scan))),
      switchMap(automations => {
        if (automations.length === 0) {
          return of([]);
        }

        return this.listRunsForScan(scan.id).pipe(
          map(runs =>
            automations.map(automation => {
              const run = runs.find(r => r.automationId === automation.id) || null;
              return { automation, run, state: WorkspaceAutomationService.getRunState(run) };
            })
          )
        );
      })
    );
  }
}
