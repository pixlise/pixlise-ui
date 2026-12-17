import { Component, Inject } from "@angular/core";
import { MAT_DIALOG_DATA, MatDialogRef } from "@angular/material/dialog";

import { ScanWorkspaceAutomation } from "src/app/modules/analysis/services/workspace-automation.service";

export type AutomationRunDetailsDialogData = {
  item: ScanWorkspaceAutomation;
};

// Shows how a scan's automated workspace generation went, including any charts that failed
@Component({
  standalone: false,
  selector: "automation-run-details-dialog",
  templateUrl: "./automation-run-details-dialog.component.html",
  styleUrls: ["./automation-run-details-dialog.component.scss"],
})
export class AutomationRunDetailsDialogComponent {
  readonly messages: string[];

  constructor(
    @Inject(MAT_DIALOG_DATA) public data: AutomationRunDetailsDialogData,
    public dialogRef: MatDialogRef<AutomationRunDetailsDialogComponent>
  ) {
    this.messages = (data.item.run?.message || "").split("\n").filter(line => line.trim().length > 0);
  }

  get statusLabel(): string {
    switch (this.data.item.state) {
      case "complete":
        return this.messages.length > 0 ? `Generated with ${this.messages.length} warning${this.messages.length === 1 ? "" : "s"}` : "Generated";
      case "running":
        return "Generating";
      case "error":
        return "Failed";
    }
    return "Not generated";
  }

  get duration(): string {
    const run = this.data.item.run;
    if (!run?.startedUnixSec || !run.completedUnixSec) {
      return "";
    }
    const secs = Math.max(0, run.completedUnixSec - run.startedUnixSec);
    return secs >= 60 ? `${Math.floor(secs / 60)}m ${secs % 60}s` : `${secs}s`;
  }

  onClose(): void {
    this.dialogRef.close();
  }
}
