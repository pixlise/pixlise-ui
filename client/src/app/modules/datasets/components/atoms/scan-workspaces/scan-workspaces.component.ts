import { Component, EventEmitter, Input, OnChanges, OnDestroy, Output, SimpleChanges } from "@angular/core";
import { MatDialog } from "@angular/material/dialog";
import { Subscription } from "rxjs";

import { ScanItem } from "src/app/generated-protos/scan";
import { ScanWorkspaceAutomation, WorkspaceAutomationService } from "src/app/modules/analysis/services/workspace-automation.service";
import { SnackbarService } from "src/app/modules/pixlisecore/pixlisecore.module";
import { ConfirmDialogComponent } from "src/app/modules/pixlisecore/components/atoms/buttons/action-button/confirm-dialog/confirm-dialog.component";
import { AutomationRunDetailsDialogComponent, AutomationRunDetailsDialogData } from "../automation-run-details-dialog/automation-run-details-dialog.component";

// Lists the workspaces for a scan: the user's default workspace, plus any automated workspaces that apply to it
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
  loading: boolean = false;

  private _sub = new Subscription();

  constructor(
    private _automationService: WorkspaceAutomationService,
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

  refresh(): void {
    this._sub.unsubscribe();
    this._sub = new Subscription();
    this.automations = [];

    if (!this.scan) {
      return;
    }

    this.loading = true;
    this._sub.add(
      this._automationService.getAutomationsForScan(this.scan).subscribe({
        next: automations => {
          this.automations = automations;
          this.loading = false;
        },
        error: err => {
          this.loading = false;
          this._snackService.openError("Failed to list automated workspaces", err);
        },
      })
    );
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
