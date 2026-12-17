import { Component, EventEmitter, Input, OnInit, Output } from "@angular/core";

import { WorkspaceAutomation } from "src/app/generated-protos/workspace-automation";
import { getEnabledAutomationExports } from "src/app/modules/analysis/services/workspace-automation-exports";
import { AUTOMATION_INSTRUMENTS, WorkspaceAutomationService } from "src/app/modules/analysis/services/workspace-automation.service";
import { SnackbarService } from "src/app/modules/pixlisecore/pixlisecore.module";

@Component({
  selector: "automation-list",
  standalone: false,
  templateUrl: "./automation-list.component.html",
  styleUrls: ["./automation-list.component.scss", "../job-list/job-list.component.scss"],
})
export class AutomationListComponent implements OnInit {
  @Input() selectedAutomationId: string = "";
  @Output() onSelectAutomation = new EventEmitter<WorkspaceAutomation>();

  automations: WorkspaceAutomation[] = [];
  // A new automation that hasn't been saved yet, listed at the top while it's being edited
  draft: WorkspaceAutomation | null = null;
  loading: boolean = false;

  constructor(
    private _automationService: WorkspaceAutomationService,
    private _snackService: SnackbarService
  ) {}

  ngOnInit(): void {
    this.refresh();
  }

  get listed(): WorkspaceAutomation[] {
    return this.draft ? [this.draft, ...this.automations] : this.automations;
  }

  refresh(): void {
    this.draft = null;
    this.loading = true;
    this._automationService.listAutomations().subscribe({
      next: automations => {
        this.automations = automations;
        this.loading = false;
      },
      error: err => {
        this.loading = false;
        this._snackService.openError("Failed to list automations", err);
      },
    });
  }

  onAddAutomation(): void {
    this.draft = WorkspaceAutomation.create({
      name: "New Automation",
      enabled: true,
      instruments: [AUTOMATION_INSTRUMENTS[0].value],
      minScanTimeUnixSec: Math.floor(Date.now() / 1000),
      exportChartImages: true,
    });
    this.onSelectAutomation.emit(this.draft);
  }

  onClickAutomation(automation: WorkspaceAutomation): void {
    // Picking a saved automation abandons an unsaved new one
    if (automation.id) {
      this.draft = null;
    }
    this.onSelectAutomation.emit(automation);
  }

  getInstrumentLabel(automation: WorkspaceAutomation): string {
    if (automation.instruments.length === 0) {
      return "Any instrument";
    }
    return automation.instruments.map(i => AUTOMATION_INSTRUMENTS.find(opt => opt.value === i)?.label || String(i)).join(", ");
  }

  getProductsLabel(automation: WorkspaceAutomation): string {
    return (
      getEnabledAutomationExports(automation)
        .map(exp => exp.shortLabel)
        .join(" + ") || "Workspace only"
    );
  }
}
