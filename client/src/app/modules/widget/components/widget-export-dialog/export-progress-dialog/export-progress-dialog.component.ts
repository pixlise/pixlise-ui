// Copyright (c) 2018-2022 California Institute of Technology (“Caltech”). U.S.
// Government sponsorship acknowledged.
// All rights reserved.
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions are
// met:
//
// * Redistributions of source code must retain the above copyright notice, this
//   list of conditions and the following disclaimer.
// * Redistributions in binary form must reproduce the above copyright notice,
//   this list of conditions and the following disclaimer in the documentation
//   and/or other materials provided with the distribution.
// * Neither the name of Caltech nor its operating division, the Jet Propulsion
//   Laboratory, nor the names of its contributors may be used to endorse or
//   promote products derived from this software without specific prior written
//   permission.
//
// THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
// AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
// IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
// ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE
// LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
// CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
// SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
// INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
// CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
// ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
// POSSIBILITY OF SUCH DAMAGE.

import { Component, Inject, OnDestroy } from "@angular/core";
import { MAT_DIALOG_DATA, MatDialogRef } from "@angular/material/dialog";
import { ExportProgressTracker, formatDuration } from "./export-progress-tracker";

export interface ExportProgressDialogData {
  tracker: ExportProgressTracker;
  title?: string;
  onCancel?: () => void;
}

@Component({
  standalone: false,
  selector: "export-progress-dialog",
  templateUrl: "./export-progress-dialog.component.html",
  styleUrls: ["./export-progress-dialog.component.scss"],
})
export class ExportProgressDialogComponent implements OnDestroy {
  // Ticks so elapsed time and ETA keep counting between progress updates
  private _timer = setInterval(() => (this.now = Date.now()), 1000);
  now: number = Date.now();
  stepsExpanded: boolean = false;

  constructor(
    public dialogRef: MatDialogRef<ExportProgressDialogComponent>,
    @Inject(MAT_DIALOG_DATA) public data: ExportProgressDialogData
  ) {}

  ngOnDestroy(): void {
    clearInterval(this._timer);
  }

  get tracker(): ExportProgressTracker {
    return this.data.tracker;
  }

  get statusLabel(): string {
    switch (this.tracker.state) {
      case "complete":
        return "Export complete";
      case "cancelled":
        return "Export cancelled";
      default:
        return this.tracker.message || "Preparing export";
    }
  }

  get elapsedLabel(): string {
    return formatDuration(this.tracker.elapsedMs);
  }

  get etaLabel(): string {
    const remaining = this.tracker.remainingMs;
    if (remaining === null) {
      return this.tracker.state === "running" ? "Calculating..." : "-";
    }
    return `~${formatDuration(remaining)}`;
  }

  get perChartLabel(): string {
    const ms = this.tracker.msPerItem;
    if (ms === null) {
      return "";
    }
    // Show a decimal for fast charts so sub-second renders don't read as 0s
    const secs = ms < 10000 ? (ms / 1000).toFixed(1) : formatDuration(ms).replace(/s$/, "");
    return `${secs}s/chart`;
  }

  formatStepTime(ms: number): string {
    return formatDuration(ms);
  }

  onCancelExport(): void {
    this.data.onCancel?.();
  }

  onClose(): void {
    this.dialogRef.close();
  }
}
