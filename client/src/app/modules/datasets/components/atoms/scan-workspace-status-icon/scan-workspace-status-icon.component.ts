import { Component, Input } from "@angular/core";

import { WorkspaceAutomationState } from "src/app/modules/analysis/services/workspace-automation.service";

@Component({
  standalone: false,
  selector: "scan-workspace-status-icon",
  template: `<mat-icon class="status-icon {{ cssClass }}">{{ icon }}</mat-icon>`,
  styleUrls: ["./scan-workspace-status-icon.component.scss"],
})
export class ScanWorkspaceStatusIconComponent {
  @Input() state: WorkspaceAutomationState = "not-generated";
  @Input() hasWarnings: boolean = false;

  get icon(): string {
    switch (this.state) {
      case "complete":
        return this.hasWarnings ? "warning" : "check_circle";
      case "running":
        return "sync";
      case "error":
        return "error";
    }
    return "radio_button_unchecked";
  }

  get cssClass(): string {
    return this.state === "complete" && this.hasWarnings ? "warn" : this.state;
  }
}
