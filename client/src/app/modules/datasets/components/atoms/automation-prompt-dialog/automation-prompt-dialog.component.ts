import { Component, Inject } from "@angular/core";
import { MAT_DIALOG_DATA, MatDialogRef } from "@angular/material/dialog";

import { WorkspaceAutomation } from "src/app/generated-protos/workspace-automation";
import { getEnabledAutomationExports } from "src/app/modules/analysis/services/workspace-automation-exports";

export interface AutomationPromptDialogData {
  scanName: string;
  automations: WorkspaceAutomation[];
}

// Returns the ids of automations to generate, or an empty list to just open the scan. Closing without choosing
// (eg Escape) returns undefined, meaning don't open at all
export type AutomationPromptDialogResult = string[] | undefined;

@Component({
  standalone: false,
  selector: "automation-prompt-dialog",
  templateUrl: "./automation-prompt-dialog.component.html",
  styleUrls: ["./automation-prompt-dialog.component.scss"],
})
export class AutomationPromptDialogComponent {
  selected = new Set<string>();

  constructor(
    @Inject(MAT_DIALOG_DATA) public data: AutomationPromptDialogData,
    public dialogRef: MatDialogRef<AutomationPromptDialogComponent, AutomationPromptDialogResult>
  ) {
    data.automations.forEach(a => this.selected.add(a.id));
  }

  getProducts(automation: WorkspaceAutomation): string {
    const products = getEnabledAutomationExports(automation).map(exp => exp.label);
    return products.length > 0 ? `Attaches ${products.join(" and ")} to this scan's files` : "Workspace only";
  }

  onToggle(id: string): void {
    if (this.selected.has(id)) {
      this.selected.delete(id);
    } else {
      this.selected.add(id);
    }
  }

  onGenerate(): void {
    this.dialogRef.close(this.data.automations.filter(a => this.selected.has(a.id)).map(a => a.id));
  }

  onSkip(): void {
    this.dialogRef.close([]);
  }
}
