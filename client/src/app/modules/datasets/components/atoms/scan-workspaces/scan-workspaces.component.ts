import { Component, EventEmitter, Input, OnChanges, OnDestroy, Output, SimpleChanges } from "@angular/core";
import { MatDialog } from "@angular/material/dialog";
import { catchError, forkJoin, map, of, Subscription } from "rxjs";

import { ScanItem } from "src/app/generated-protos/scan";
import { ScreenConfiguration } from "src/app/generated-protos/screen-configuration";
import { ScreenConfigurationListReq } from "src/app/generated-protos/screen-configuration-msgs";
import { ScanWorkspaceAutomation, WorkspaceAutomationService } from "src/app/modules/analysis/services/workspace-automation.service";
import { APIDataService, SnackbarService } from "src/app/modules/pixlisecore/pixlisecore.module";
import { ConfirmDialogComponent } from "src/app/modules/pixlisecore/components/atoms/buttons/action-button/confirm-dialog/confirm-dialog.component";
import { UserOptionsService } from "src/app/modules/settings/services/user-options.service";
import { AutomationRunDetailsDialogComponent, AutomationRunDetailsDialogData } from "../automation-run-details-dialog/automation-run-details-dialog.component";

function isOwnDefaultWorkspace(id: string, userId: string, scanId: string): boolean {
  return !!userId && id === `${userId}-${scanId}`;
}

export type ScanWorkspaceSection = {
  label: string;
  workspaces: ScreenConfiguration[];
  shared: boolean;
};

@Component({
  standalone: false,
  selector: "scan-workspaces",
  templateUrl: "./scan-workspaces.component.html",
  styleUrls: ["./scan-workspaces.component.scss"],
})
export class ScanWorkspacesComponent implements OnChanges, OnDestroy {
  @Input() scan: ScanItem | null = null;
  @Input() canEdit: boolean = false;

  @Output() openDefault = new EventEmitter<void>();
  @Output() openWorkspace = new EventEmitter<string>();
  @Output() generate = new EventEmitter<string[]>();

  automations: ScanWorkspaceAutomation[] = [];
  userCreated: ScreenConfiguration[] = [];
  shared: ScreenConfiguration[] = [];
  loading: boolean = false;

  private _sub = new Subscription();

  constructor(
    private _automationService: WorkspaceAutomationService,
    private _dataService: APIDataService,
    private _userOptionsService: UserOptionsService,
    private _snackService: SnackbarService,
    private _dialog: MatDialog
  ) {}

  ngOnChanges(changes: SimpleChanges): void {
    if (changes["scan"]) {
      this.refresh();
    }
  }

  ngOnDestroy(): void {
    this._sub.unsubscribe();
  }

  get workspaceSections(): ScanWorkspaceSection[] {
    return [
      { label: "User Created", workspaces: this.userCreated, shared: false },
      { label: "Shared", workspaces: this.shared, shared: true },
    ].filter(section => section.workspaces.length > 0);
  }

  refresh(): void {
    this._sub.unsubscribe();
    this._sub = new Subscription();
    this.automations = [];
    this.userCreated = [];
    this.shared = [];

    if (!this.scan) {
      return;
    }

    const scanId = this.scan.id;
    this.loading = true;

    const automations$ = this._automationService.getAutomationsForScan(this.scan).pipe(
      catchError(err => {
        this._snackService.openError("Failed to list automated workspaces", err);
        return of([] as ScanWorkspaceAutomation[]);
      })
    );
    const workspaces$ = this._dataService.sendScreenConfigurationListRequest(ScreenConfigurationListReq.create({})).pipe(
      map(resp => resp.screenConfigurations),
      catchError(err => {
        this._snackService.openError("Failed to list workspaces", err);
        return of([] as ScreenConfiguration[]);
      })
    );

    this._sub.add(
      forkJoin({ automations: automations$, workspaces: workspaces$ }).subscribe({
        next: ({ automations, workspaces }) => {
          if (this.scan?.id !== scanId) {
            return;
          }
          this.automations = automations;
          this.splitWorkspaces(workspaces, automations);
          this.loading = false;
        },
        error: () => {
          this.loading = false;
        },
      })
    );
  }

  private splitWorkspaces(workspaces: ScreenConfiguration[], automations: ScanWorkspaceAutomation[]): void {
    const scanId = this.scan?.id;
    if (!scanId) {
      return;
    }

    const myId = this._userOptionsService.userDetails.info?.id || "";
    const automatedIds = new Set(automations.map(item => item.run?.workspaceId).filter((id): id is string => !!id));

    const byParent = new Map<string, ScreenConfiguration[]>();
    workspaces.forEach(workspace => {
      const parentId = workspace.snapshotParentId || workspace.id;
      const group = byParent.get(parentId) || [];
      group.push(workspace);
      byParent.set(parentId, group);
    });

    const matching: ScreenConfiguration[] = [];
    byParent.forEach((group, parentId) => {
      const parent = group.find(workspace => workspace.id === parentId);
      const chosen =
        parent ||
        group.slice().sort((a, b) => (b.owner?.createdUnixSec || b.modifiedUnixSec) - (a.owner?.createdUnixSec || a.modifiedUnixSec))[0];

      if (!chosen?.name || isOwnDefaultWorkspace(chosen.id, myId, scanId) || automatedIds.has(chosen.id)) {
        return;
      }
      if (!chosen.scanConfigurations?.[scanId]) {
        return;
      }
      matching.push(chosen);
    });

    matching.sort((a, b) => (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base" }));

    this.userCreated = matching.filter(workspace => !!myId && workspace.owner?.creatorUser?.id === myId);
    this.shared = matching.filter(workspace => !myId || workspace.owner?.creatorUser?.id !== myId);
  }

  get pendingIds(): string[] {
    return this.automations.filter(a => a.state === "not-generated" || a.state === "error").map(a => a.automation.id);
  }

  getGenerateTooltip(item: ScanWorkspaceAutomation): string {
    switch (item.state) {
      case "complete":
        return "Regenerate: make a new workspace and replace the attached files";
      case "running":
        // The API refuses this if someone else's run is still in progress
        return "Restart a run that was interrupted (eg the browser tab was closed)";
      case "error":
        return "Retry";
    }
    return "Generate this workspace now";
  }

  onShowDetails(item: ScanWorkspaceAutomation): void {
    if (item.run) {
      this._dialog.open<AutomationRunDetailsDialogComponent, AutomationRunDetailsDialogData>(AutomationRunDetailsDialogComponent, { data: { item } });
    }
  }

  onGenerate(item: ScanWorkspaceAutomation): void {
    // Regenerating replaces what's there, and restarting could clash with a run in progress, so check first
    const confirmText =
      item.state === "complete"
        ? `Regenerate ${item.automation.name}? This makes a new workspace and replaces the files it attached to this scan. It can take 15+ minutes.`
        : item.state === "running"
          ? `${item.automation.name} may still be generating (started by ${item.run?.runUser?.name || "another user"}). Restart it anyway?`
          : "";

    if (!confirmText) {
      this.generate.emit([item.automation.id]);
      return;
    }

    this._dialog
      .open(ConfirmDialogComponent, { data: { confirmText } })
      .afterClosed()
      .subscribe((confirmed: boolean) => {
        if (confirmed) {
          this.generate.emit([item.automation.id]);
        }
      });
  }
}
