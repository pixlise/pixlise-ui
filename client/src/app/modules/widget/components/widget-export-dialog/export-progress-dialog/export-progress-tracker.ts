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

export type ExportProgressUpdate = {
  percent: number;
  message: string;
  completed?: number;
  total?: number;
};

export type ExportProgressStep = {
  message: string;
  elapsedMs: number;
};

export type ExportProgressState = "running" | "complete" | "cancelled";

const MAX_STEPS = 2000;

export class ExportProgressTracker {
  readonly startTime: number = Date.now();
  endTime: number | null = null;
  state: ExportProgressState = "running";

  percent: number = 0;
  message: string = "";
  completed: number = 0;
  total: number = 0;

  steps: ExportProgressStep[] = [];

  update(progress: ExportProgressUpdate): void {
    this.percent = progress.percent;
    this.completed = progress.completed ?? this.completed;
    this.total = progress.total ?? this.total;

    if (progress.message && progress.message !== this.message) {
      this.steps.unshift({ message: progress.message, elapsedMs: Date.now() - this.startTime });
      if (this.steps.length > MAX_STEPS) {
        this.steps.pop();
      }
    }
    this.message = progress.message;
  }

  finish(state: ExportProgressState): void {
    if (this.state === "running") {
      this.state = state;
      this.endTime = Date.now();
    }
  }

  get elapsedMs(): number {
    return (this.endTime ?? Date.now()) - this.startTime;
  }

  get msPerItem(): number | null {
    if (this.completed <= 0) {
      return null;
    }
    return this.elapsedMs / this.completed;
  }

  get remainingMs(): number | null {
    const perItem = this.msPerItem;
    if (this.state !== "running" || perItem === null || this.total <= 0) {
      return null;
    }
    return perItem * (this.total - this.completed);
  }
}

export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  if (hours > 0) {
    return `${hours}h ${mins}m`;
  }
  if (mins > 0) {
    return `${mins}m ${secs}s`;
  }
  return `${secs}s`;
}
