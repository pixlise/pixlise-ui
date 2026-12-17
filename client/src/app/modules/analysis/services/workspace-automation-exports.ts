import { WorkspaceAutomation } from "src/app/generated-protos/workspace-automation";
import { ChartImageExportResult } from "src/app/modules/analysis/services/workspace-chart-image-exporter.service";
import { makeValidFileName } from "src/app/utils/utils";

// A file an automation attaches to the scan
export type AutomationProduct = {
  name: string;
  data: Blob;
  folder: string;
};

// Something an automation can export & attach to the scan's files. To add a new export, add an entry to
// AUTOMATION_EXPORTS (and a field to WorkspaceAutomation to store whether it's enabled)
export interface AutomationExportDef {
  id: string;
  label: string;
  shortLabel: string;
  isEnabled(automation: WorkspaceAutomation): boolean;
  setEnabled(automation: WorkspaceAutomation, enabled: boolean): void;
  // Returns an error if the automation isn't configured well enough to run this export
  validate?(automation: WorkspaceAutomation, hasPendingFile: boolean): string;
  getProducts(automation: WorkspaceAutomation, result: ChartImageExportResult): AutomationProduct[];
}

export const AUTOMATION_EXPORTS: AutomationExportDef[] = [
  {
    id: "pptx",
    label: "PowerPoint Slides .pptx",
    shortLabel: ".pptx",
    isEnabled: a => a.exportPptx,
    setEnabled: (a, enabled) => (a.exportPptx = enabled),
    validate: (a, hasPendingFile) => (a.pptxTemplateName || hasPendingFile ? "" : "Choose a PowerPoint template, or untick PowerPoint export"),
    getProducts: (a, result) => result.pptxFiles.map(pptx => ({ name: pptx.fileName, data: pptx.data, folder: "" })),
  },
  {
    id: "png",
    label: "All Workspace Charts .png",
    shortLabel: ".png",
    isEnabled: a => a.exportChartImages,
    setEnabled: (a, enabled) => (a.exportChartImages = enabled),
    // Each chart is its own file (so they can be previewed), in one folder named for the automation
    getProducts: (a, result) =>
      result.files.map(file => ({
        name: file.subFolder ? `${file.subFolder} - ${file.fileName}` : file.fileName,
        data: file.data,
        folder: `${makeValidFileName(a.name)} Charts`,
      })),
  },
];

export function getEnabledAutomationExports(automation: WorkspaceAutomation): AutomationExportDef[] {
  return AUTOMATION_EXPORTS.filter(exp => exp.isEnabled(automation));
}
