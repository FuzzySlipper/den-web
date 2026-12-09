import { Component, computed, effect, inject, signal } from '@angular/core';
import { LocalTimeComponent, MarkdownEditorDialogComponent } from '@den-web/components';
import {
  artifactDimensions,
  artifactDisplayName,
  artifactRetentionLabel,
  extractArtifactReferences,
  formatArtifactByteCount,
  messageIntentLabel,
  type ArtifactReference,
  type TaskSortMode,
  type TaskStatusFilter,
} from '@den-web/domain';
import { ArtifactEvidenceComponent, type ArtifactEvidenceItem } from '@den-web/feature-artifacts';
import type {
  DenHumanAcceptanceLifecycleEffect,
  DenHumanAcceptanceReview,
  DenManualReviewReceipt,
  DenMessage,
  DenTaskDetail,
  DenTaskSummary,
} from '@den-web/protocol';
import {
  ARTIFACTS_STORE,
  DEN_CLOCK,
  DEN_HOTKEY,
  stateValue,
  TASKS_STORE,
  WORKSPACE_STORE,
  taskMessagesFetchLimit,
} from '@den-web/store';

interface FilterOption {
  readonly value: string;
  readonly filter: TaskStatusFilter;
  readonly label: string;
}

interface SortOption {
  readonly value: TaskSortMode;
  readonly label: string;
}

type MobilePane = 'list' | 'detail';

const filterOptions: readonly FilterOption[] = [
  { value: 'active', filter: 'active', label: 'Active' },
  { value: '__all', filter: null, label: 'All' },
  { value: 'backlog', filter: 'backlog', label: 'Backlog' },
  { value: 'planned', filter: 'planned', label: 'Planned' },
  { value: 'in_progress', filter: 'in_progress', label: 'In Progress' },
  { value: 'review', filter: 'review', label: 'Review' },
  { value: 'blocked', filter: 'blocked', label: 'Blocked' },
  { value: 'waiting_on_dependencies', filter: 'waiting_on_dependencies', label: 'Waiting' },
  { value: 'done', filter: 'done', label: 'Done' },
];

const sortOptions: readonly SortOption[] = [
  { value: 'id', label: 'ID' },
  { value: 'priority', label: 'Priority' },
];

const editableStatuses: readonly string[] = ['backlog', 'planned', 'in_progress', 'review', 'blocked', 'done', 'cancelled'];
const taskListQuietRefreshMs = 15000;

@Component({
  selector: 'den-task-cockpit',
  standalone: true,
  imports: [MarkdownEditorDialogComponent, ArtifactEvidenceComponent, LocalTimeComponent],
  styles: [
    `
      :host {
        display: block;
        height: 100%;
        min-height: 0;
        min-width: 0;
        overflow: hidden;
      }

      .task-cockpit {
        display: grid;
        grid-template-columns: minmax(320px, 0.9fr) minmax(380px, 1.2fr);
        height: 100%;
        min-height: 0;
        overflow: hidden;
      }

      .task-list,
      .task-detail {
        height: 100%;
        min-height: 0;
        min-width: 0;
      }

      .task-detail {
        display: grid;
        grid-template-rows: minmax(0, 1fr);
        overflow: hidden;
      }

      .task-list {
        border-right: 1px solid var(--den-border);
        container-type: inline-size;
        display: grid;
        grid-template-rows: auto auto minmax(0, 1fr);
      }

      header {
        border-bottom: 1px solid var(--den-border);
        padding: 18px 20px;
      }

      h2,
      h3 {
        margin: 0;
      }

      h2 {
        font-size: var(--den-font-size-xl);
        line-height: var(--den-line-height-tight);
      }

      h3 {
        font-size: var(--den-font-size-lg);
        line-height: var(--den-line-height-snug);
      }

      .subtle,
      .meta,
      .state {
        color: var(--den-muted);
        font-size: var(--den-font-size-md);
      }

      .toolbar {
        align-items: center;
        border-bottom: 1px solid var(--den-border);
        display: grid;
        gap: 10px;
        grid-template-columns: minmax(130px, 1fr) minmax(110px, auto) minmax(90px, auto) auto;
        padding: 12px;
      }

      input,
      select {
        background: var(--den-input);
        border: 1px solid var(--den-border);
        border-radius: 6px;
        box-sizing: border-box;
        color: var(--den-text);
        font: inherit;
        min-height: 36px;
        min-width: 0;
        padding: 0 10px;
      }

      label {
        align-items: center;
        color: var(--den-muted);
        display: inline-flex;
        font-size: var(--den-font-size-md);
        gap: 7px;
        white-space: nowrap;
      }

      .rows {
        min-height: 0;
        overflow: auto;
        padding: 8px;
      }

      .row {
        appearance: none;
        background: transparent;
        border: 1px solid transparent;
        border-radius: 6px;
        color: var(--den-text);
        cursor: pointer;
        display: grid;
        margin: 0;
        min-height: 42px;
        padding: 7px 10px;
        text-align: left;
        width: 100%;
      }

      .row:hover,
      .row:focus-visible {
        background: var(--den-hover);
        border-color: var(--den-border-strong);
        outline: none;
      }

      .row[aria-pressed='true'] {
        background: var(--den-selected);
        border-color: var(--den-accent);
      }

      .row-title {
        align-items: center;
        display: flex;
        gap: 8px;
        min-width: 0;
      }

      .row-title strong {
        font-size: var(--den-font-size-sm);
        line-height: var(--den-line-height-snug);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .badge {
        align-items: center;
        border: 1px solid var(--den-border);
        border-radius: 999px;
        color: var(--den-muted);
        display: inline-flex;
        flex: 0 0 auto;
        font-size: var(--den-font-size-xs);
        gap: 5px;
        padding: 2px 7px;
      }

      .status-icon { font-size: var(--den-font-size-xs); line-height: 1; }
      .status-icon--planned { color: var(--den-muted); }
      .status-icon--in-progress { color: var(--den-accent); }
      .status-icon--review { color: var(--den-warning); }
      .status-icon--blocked { color: var(--den-danger); }
      .status-icon--done,
      .status-icon--cancelled,
      .status-icon--unknown { color: var(--den-border-strong); }

      .waiting {
        border-color: var(--den-warning-border);
        color: var(--den-warning);
      }

      .detail-body {
        box-sizing: border-box;
        display: grid;
        gap: 18px;
        height: 100%;
        min-height: 0;
        overflow: auto;
        padding: 20px;
      }

      .detail-head {
        display: grid;
        gap: 8px;
      }

      .detail-grid {
        display: grid;
        gap: 10px;
        grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      }

      .metric,
      .section {
        border: 1px solid var(--den-border);
        border-radius: 8px;
        padding: 12px;
      }

      .metric span,
      .section-title {
        color: var(--den-muted);
        display: block;
        font-size: var(--den-font-size-xs);
        font-weight: 700;
        margin-bottom: 6px;
        text-transform: uppercase;
      }

      .metric strong {
        display: block;
        font-size: var(--den-font-size-base);
      }

      .status-control { width: 100%; }

      .section-head {
        align-items: center;
        display: flex;
        gap: 12px;
        justify-content: space-between;
        margin-bottom: 8px;
      }

      .section-head .section-title {
        margin: 0;
      }

      .edit-button {
        appearance: none;
        background: var(--den-input);
        border: 1px solid var(--den-border);
        border-radius: 6px;
        color: var(--den-text);
        cursor: pointer;
        font: inherit;
        min-height: 30px;
        padding: 0 10px;
      }

      .edit-button:hover,
      .edit-button:focus-visible {
        background: var(--den-hover);
        border-color: var(--den-border-strong);
        outline: none;
      }

      .description-body { margin: 0; white-space: pre-wrap; }

      .acceptance-actions,
      .acceptance-result-head {
        align-items: center;
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
        justify-content: space-between;
      }

      .acceptance-button,
      .acceptance-form button {
        appearance: none;
        background: var(--den-input);
        border: 1px solid var(--den-border);
        border-radius: 6px;
        color: var(--den-text);
        cursor: pointer;
        font: inherit;
        min-height: 36px;
        padding: 0 12px;
      }

      .acceptance-button:hover,
      .acceptance-button:focus-visible,
      .acceptance-form button:hover,
      .acceptance-form button:focus-visible {
        background: var(--den-hover);
        border-color: var(--den-border-strong);
        outline: none;
      }

      .acceptance-button.primary,
      .acceptance-form button.primary {
        border-color: var(--den-accent);
      }

      .manual-review-button {
        border-color: var(--den-warning);
      }

      .manual-review-status,
      .manual-review-result {
        display: grid;
        gap: 4px;
        margin-top: 10px;
      }

      .manual-review-result {
        border-top: 1px solid var(--den-border);
        padding-top: 10px;
      }

      .acceptance-form {
        border-top: 1px solid var(--den-border);
        display: grid;
        gap: 12px;
        margin-top: 12px;
        padding-top: 12px;
      }

      .acceptance-form label {
        align-items: stretch;
        display: grid;
        gap: 5px;
        white-space: normal;
      }

      .acceptance-form textarea {
        background: var(--den-input);
        border: 1px solid var(--den-border);
        border-radius: 6px;
        box-sizing: border-box;
        color: var(--den-text);
        font: inherit;
        min-height: 72px;
        padding: 8px 10px;
        resize: vertical;
        width: 100%;
      }

      .acceptance-fields {
        display: grid;
        gap: 10px;
        grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      }

      .acceptance-preview,
      .acceptance-result {
        background: var(--den-selected);
        border: 1px solid var(--den-border);
        border-radius: 6px;
        margin: 0;
        padding: 10px;
      }

      .acceptance-records {
        display: grid;
        gap: 8px;
        margin-top: 12px;
      }

      .acceptance-record {
        border-left: 3px solid var(--den-accent);
        display: grid;
        gap: 4px;
        padding: 6px 9px;
      }

      .acceptance-record p,
      .acceptance-result p { margin: 0; }

      .warning-list { color: var(--den-warning); }

      .section ul {
        display: grid;
        gap: 8px;
        list-style: none;
        margin: 0;
        padding: 0;
      }

      .section li {
        color: var(--den-text);
        font-size: var(--den-font-size-md);
      }

      .task-reference {
        appearance: none;
        background: transparent;
        border: 1px solid transparent;
        border-radius: 6px;
        color: var(--den-text);
        cursor: pointer;
        display: grid;
        font: inherit;
        gap: 3px;
        padding: 6px 8px;
        text-align: left;
        width: 100%;
      }

      .task-reference:hover,
      .task-reference:focus-visible {
        background: var(--den-hover);
        border-color: var(--den-border-strong);
        outline: none;
      }

      .task-reference strong {
        font-size: var(--den-font-size-md);
        font-weight: 600;
        line-height: var(--den-line-height-snug);
      }

      .task-reference span {
        color: var(--den-muted);
        font-size: var(--den-font-size-sm);
        line-height: var(--den-line-height-snug);
      }

      .recent-messages {
        max-height: 320px;
        overflow: auto;
        padding-right: 2px;
      }

      .message-reference {
        appearance: none;
        background: transparent;
        border: 1px solid transparent;
        border-radius: 6px;
        color: var(--den-text);
        cursor: pointer;
        display: grid;
        font: inherit;
        gap: 3px;
        min-width: 0;
        padding: 6px 8px;
        text-align: left;
        width: 100%;
      }

      .message-reference:hover,
      .message-reference:focus-visible {
        background: var(--den-hover);
        border-color: var(--den-border-strong);
        outline: none;
      }

      .message-reference strong {
        font-size: var(--den-font-size-sm);
        font-weight: 600;
        line-height: var(--den-line-height-snug);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .message-reference span {
        color: var(--den-muted);
        font-size: var(--den-font-size-sm);
        line-height: var(--den-line-height-snug);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .message-overlay-backdrop {
        align-items: center;
        background: rgba(18, 24, 38, 0.46);
        box-sizing: border-box;
        display: grid;
        inset: 0;
        justify-items: center;
        padding: 24px;
        position: fixed;
        z-index: 40;
      }

      .message-overlay {
        background: var(--den-panel);
        border: 1px solid var(--den-border-strong);
        border-radius: 8px;
        box-shadow: 0 24px 80px rgba(15, 23, 42, 0.24);
        color: var(--den-text);
        display: grid;
        grid-template-rows: auto minmax(0, 1fr);
        max-height: min(640px, calc(100vh - 48px));
        max-width: min(760px, calc(100vw - 48px));
        overflow: hidden;
        width: 100%;
      }

      .message-overlay-head {
        align-items: start;
        border-bottom: 1px solid var(--den-border);
        display: flex;
        gap: 12px;
        justify-content: space-between;
        padding: 14px 16px;
      }

      .message-overlay-title {
        display: grid;
        gap: 2px;
        min-width: 0;
      }

      .message-overlay-title strong {
        font-size: var(--den-font-size-md);
        line-height: var(--den-line-height-snug);
      }

      .message-overlay-title .meta {
        color: var(--den-muted);
        font-size: var(--den-font-size-xs);
        line-height: var(--den-line-height-snug);
      }

      .message-overlay-head button {
        appearance: none;
        background: var(--den-input);
        border: 1px solid var(--den-border);
        border-radius: 6px;
        color: var(--den-text);
        cursor: pointer;
        flex: 0 0 auto;
        font: inherit;
        min-height: 32px;
        padding: 0 12px;
      }

      .message-overlay-head button:hover,
      .message-overlay-head button:focus-visible {
        background: var(--den-hover);
        border-color: var(--den-border-strong);
        outline: none;
      }

      .message-overlay-body {
        min-height: 0;
        overflow: auto;
        padding: 16px;
      }

      .message-body {
        font: inherit;
        line-height: var(--den-line-height-normal);
        margin: 0 0 12px;
        overflow-wrap: anywhere;
        white-space: pre-wrap;
      }

      .error {
        color: var(--den-danger);
      }

      .mobile-back {
        display: none;
      }

      @container (max-width: 440px) {
        .toolbar {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
      }

      @media (max-width: 920px) {
        .task-cockpit {
          grid-template-columns: 1fr;
          height: auto;
          min-height: calc(100vh - 250px);
          overflow: visible;
        }

        .message-overlay-backdrop {
          padding: 12px;
        }

        .message-overlay {
          max-height: calc(100vh - 24px);
          max-width: calc(100vw - 24px);
        }

        .task-list {
          border-right: 0;
          min-height: calc(100vh - 250px);
        }

        .task-detail {
          display: none;
          min-height: calc(100vh - 250px);
        }

        .task-cockpit.show-detail .task-list {
          display: none;
        }

        .task-cockpit.show-detail .task-detail {
          display: grid;
        }

        .toolbar {
          grid-template-columns: 1fr;
        }

        header {
          padding: 14px;
        }

        .detail-body {
          padding: 14px;
        }

        .mobile-back {
          appearance: none;
          background: var(--den-input);
          border: 1px solid var(--den-border);
          border-radius: 6px;
          color: var(--den-text);
          cursor: pointer;
          display: inline-flex;
          font: inherit;
          justify-content: center;
          min-height: 34px;
          padding: 0 12px;
          width: max-content;
        }

        .mobile-back:hover,
        .mobile-back:focus-visible {
          background: var(--den-hover);
          border-color: var(--den-border-strong);
          outline: none;
        }
      }
    `,
  ],
  template: `
    <section class="task-cockpit" aria-label="Tasks" [class.show-detail]="mobilePane() === 'detail'">
      <div class="task-list">
        <header>
          <h2>Tasks</h2>
          <div class="subtle">{{ selectedProjectId() || 'Select a project' }}</div>
        </header>

        <div class="toolbar" aria-label="Task controls">
          <input
            type="search"
            aria-label="Search tasks"
            placeholder="Search tasks"
            [value]="query()"
            (input)="setQuery($event)"
          />
          <select aria-label="Task status filter" [value]="filterValue()" (change)="setFilter($event)">
            @for (option of filters; track option.value) {
              <option [value]="option.value">{{ option.label }}</option>
            }
          </select>
          <select aria-label="Task sort" [value]="sortMode()" (change)="setSortMode($event)">
            @for (option of sortOptions; track option.value) {
              <option [value]="option.value">{{ option.label }}</option>
            }
          </select>
          <label>
            <input type="checkbox" [checked]="flat()" (change)="setFlat($event)" />
            Flat
          </label>
        </div>

        <div class="rows">
          @if (!selectedProjectId()) {
            <p class="state">No project selected</p>
          } @else {
            @switch (tasks().kind) {
              @case ('idle') {
                <p class="state">Ready</p>
              }
              @case ('loading') {
                <p class="state">Loading tasks</p>
              }
              @case ('error') {
                <p class="state error">{{ errorText(tasksError()) }}</p>
              }
              @case ('data') {
                @if (rows().length === 0) {
                  <p class="state">No matching tasks</p>
                } @else {
                  @for (row of rows(); track row.task.id) {
                    <button
                      type="button"
                      class="row"
                      [style.padding-left.px]="12 + row.depth * 18"
                      [attr.aria-pressed]="row.task.id === selectedTaskId()"
                      (click)="selectTask(row.task)"
                    >
                      <span class="row-title">
                        <span class="badge">
                          <span
                            [class]="statusIconClass(row.task.status)"
                            role="img"
                            [attr.aria-label]="statusLabel(row.task.status || 'unknown')"
                            [attr.title]="statusLabel(row.task.status || 'unknown')"
                          >{{ statusIcon(row.task.status) }}</span>
                          #{{ row.task.id }}
                        </span>
                        <strong>{{ row.task.title || 'Untitled task' }}</strong>
                      </span>
                    </button>
                  }
                }
              }
            }
          }
        </div>
      </div>

      <article class="task-detail" aria-label="Task detail">
        @switch (selectedTask().kind) {
          @case ('idle') {
            <div class="detail-body">
              <button type="button" class="mobile-back" (click)="showTaskList()">Back to tasks</button>
              <p class="state">Select a task</p>
            </div>
          }
          @case ('loading') {
            <div class="detail-body">
              <button type="button" class="mobile-back" (click)="showTaskList()">Back to tasks</button>
              <p class="state">Loading task detail</p>
            </div>
          }
          @case ('error') {
            <div class="detail-body">
              <button type="button" class="mobile-back" (click)="showTaskList()">Back to tasks</button>
              <p class="state error">{{ errorText(selectedTaskError()) }}</p>
            </div>
          }
          @case ('data') {
            @let detail = selectedTaskDetail();
            @if (detail) {
            <div class="detail-body">
              <button type="button" class="mobile-back" (click)="showTaskList()">Back to tasks</button>
              <div class="detail-head">
                <h3>#{{ detail.task.id }} {{ detail.task.title || 'Untitled task' }}</h3>
                <div class="meta">{{ projectHandle(detail.task.project_id || selectedProjectId()) }}</div>
              </div>

              <div class="tag-strip" style="display: flex; flex-wrap: wrap; gap: 6px;" aria-label="Task tags">
                @if ((detail.task.tags ?? []).length === 0) {
                  <span class="state">No tags</span>
                } @else {
                  @for (tag of detail.task.tags; track tag) {
                    <span class="badge">{{ tag }}</span>
                  }
                }
              </div>

              <div class="detail-grid">
                <div class="metric">
                  <span>Status</span>
                  <select
                    class="status-control"
                    aria-label="Task status"
                    [value]="detail.task.status || ''"
                    (change)="changeStatus($event, detail)"
                  >
                    @if (!detail.task.status) {
                      <option value="" [selected]="!detail.task.status">unknown</option>
                    }
                    @for (status of statuses; track status) {
                      <option [value]="status" [selected]="status === detail.task.status">{{ statusLabel(status) }}</option>
                    }
                  </select>
                </div>
                <div class="metric">
                  <span>Assignee</span>
                  <strong>{{ detail.task.assigned_to || 'unassigned' }}</strong>
                </div>
                <div class="metric">
                  <span>Priority</span>
                  <strong>{{ detail.task.priority ?? 'none' }}</strong>
                </div>
                @if (detail.task.updated_at) {
                  <div class="metric">
                    <span>Updated</span>
                    <strong><den-local-time [value]="detail.task.updated_at" /></strong>
                  </div>
                }
              </div>

              @if (editError()) {
                <p class="state error">{{ editError() }}</p>
              }

              <section class="section" aria-label="Description">
                <div class="section-head">
                  <span class="section-title">Description</span>
                  <button type="button" class="edit-button" (click)="openDescriptionEditor(detail)">Edit</button>
                </div>
                @if (detail.task.description) {
                  <p class="meta description-body">{{ detail.task.description }}</p>
                } @else {
                  <p class="state">No description</p>
                }
              </section>

              <section class="section" aria-label="Human acceptance">
                <div class="acceptance-actions">
                  <div>
                    <span class="section-title">Human acceptance</span>
                    <span class="meta">A human observation; independent reviews and gates are unchanged.</span>
                  </div>
                  <div class="acceptance-actions">
                    @if (!taskReadOnly()) {
                      <button type="button" class="acceptance-button primary" (click)="openAcceptanceComposer(detail)">Looks good</button>
                    } @else {
                      <span class="meta">Read-only project</span>
                    }
                    @if (manualReviewActionVisible(detail)) {
                      <button
                        type="button"
                        class="acceptance-button manual-review-button"
                        [disabled]="manualReviewSubmitting()"
                        (click)="requestManualReview(detail)"
                      >{{ manualReviewButtonLabel() }}</button>
                    }
                  </div>
                </div>

                @if (manualReviewStatusVisible(detail)) {
                  <div class="manual-review-status" aria-live="polite">
                    @switch (manualReviewCapabilityState().kind) {
                      @case ('loading') {
                        <span class="meta">Checking review readiness…</span>
                      }
                      @case ('error') {
                        <div class="acceptance-actions">
                          <span class="state error" role="alert">Review readiness unavailable: {{ errorText(manualReviewCapabilityError()) }}</span>
                          <button type="button" class="acceptance-button" (click)="retryManualReviewCapability(detail)">Retry</button>
                        </div>
                      }
                      @case ('data') {
                        @if (!manualReviewCapabilityValue()?.eligible) {
                          <span class="meta">{{ manualReviewCapabilityValue()?.detail || 'Manual review is not currently available.' }}</span>
                        }
                      }
                    }
                  </div>
                }

                @if (manualReviewError()) {
                  <p class="manual-review-status state error" role="alert">{{ errorText(manualReviewError()) }}</p>
                }

                @if (manualReviewReceipt(); as receipt) {
                  <div class="manual-review-result" aria-live="polite">
                    <strong>Review request submitted</strong>
                    <span>{{ receipt.message }}</span>
                    <span class="meta">{{ manualReviewModeLabel(receipt.mode) }} · {{ receipt.status }}</span>
                  </div>
                }

                @if (acceptanceComposerOpen()) {
                  <form class="acceptance-form" aria-label="Record human acceptance" (submit)="submitHumanAcceptance($event, detail, reviewer.value, rationale.value, revision.value, build.value, environment.value, evidence.value, lifecycle.value)">
                    <div class="acceptance-fields">
                      <label>
                        Reviewer identity
                        <input #reviewer name="reviewer" value="human" required autofocus />
                      </label>
                      <label>
                        Lifecycle effect
                        <select #lifecycle name="lifecycle" [value]="acceptanceLifecycle()" (change)="changeAcceptanceLifecycle($event)">
                          <option value="record_only">Record only</option>
                          <option value="complete_task">Complete task</option>
                          <option value="complete_task_and_parent">Complete task and eligible parent</option>
                        </select>
                      </label>
                    </div>
                    <label>
                      Observation
                      <textarea #rationale name="rationale" placeholder="Looks good.">Looks good.</textarea>
                    </label>
                    <div class="acceptance-fields">
                      <label>Reviewed revision <input #revision name="revision" /></label>
                      <label>Reviewed build <input #build name="build" /></label>
                      <label>Environment <input #environment name="environment" /></label>
                    </div>
                    <label>
                      Evidence links (one per line)
                      <textarea #evidence name="evidence" placeholder="https://…"></textarea>
                    </label>
                    <p class="acceptance-preview" aria-live="polite"><strong>Will change:</strong> {{ acceptanceEffectSummary(detail) }}</p>
                    @if (acceptanceError()) {
                      <p class="state error" role="alert">{{ acceptanceError() }}</p>
                    }
                    <div class="acceptance-actions">
                      <button type="button" (click)="closeAcceptanceComposer()">Cancel</button>
                      <button type="submit" class="primary" [disabled]="acceptanceSubmitting()">
                        {{ acceptanceSubmitting() ? 'Recording…' : 'Confirm looks good' }}
                      </button>
                    </div>
                  </form>
                }

                @if (acceptanceResult(); as result) {
                  <div class="acceptance-result" aria-live="polite">
                    <div class="acceptance-result-head">
                      <strong>Recorded human acceptance</strong>
                      <span class="badge">{{ lifecycleLabel(result.acceptance.lifecycle_effect) }}</span>
                    </div>
                    <p>{{ result.acceptance.rationale }}</p>
                    <p class="meta">Task: {{ result.acceptance.task_status_before }} → {{ result.acceptance.task_status_after }} · Audit {{ result.audit_handle }}</p>
                    @if (result.parent) {
                      <p class="meta">Parent #{{ result.parent.id }}: {{ result.acceptance.parent_status_before }} → {{ result.acceptance.parent_status_after }}</p>
                    }
                    @if (result.warnings.length > 0) {
                      <ul class="warning-list" aria-label="Acceptance warnings">
                        @for (warning of result.warnings; track warning) { <li>{{ warning }}</li> }
                      </ul>
                    }
                  </div>
                }

                <div class="acceptance-records" aria-label="Human acceptance records">
                  @if ((detail.human_acceptance_reviews ?? []).length === 0) {
                    <p class="state">No human acceptance recorded</p>
                  } @else {
                    @for (acceptance of detail.human_acceptance_reviews; track acceptance.id) {
                      <div class="acceptance-record">
                        <strong><span class="badge">Human · Looks good</span> {{ acceptance.reviewer_identity }}</strong>
                        <p>{{ acceptance.rationale }}</p>
                        <span class="meta">{{ lifecycleLabel(acceptance.lifecycle_effect) }} @if (acceptance.created_at) { · <den-local-time [value]="acceptance.created_at" /> }</span>
                      </div>
                    }
                  }
                </div>
              </section>

              <section class="section" aria-label="Dependencies">
                <span class="section-title">Dependencies</span>
                @if ((detail.dependencies ?? []).length === 0) {
                  <p class="state">No dependencies</p>
                } @else {
                  <ul>
                    @for (dependency of detail.dependencies; track dependency.id) {
                      <li>
                        <button type="button" class="task-reference" (click)="openTaskReference(dependency)">
                          <strong>#{{ dependency.id }} {{ dependency.title || 'Untitled task' }}</strong>
                          <span>{{ taskReferenceMeta(dependency) }}</span>
                        </button>
                      </li>
                    }
                  </ul>
                }
              </section>

              <section class="section" aria-label="Subtasks">
                <span class="section-title">Subtasks</span>
                @if ((detail.subtasks ?? []).length === 0) {
                  <p class="state">No subtasks</p>
                } @else {
                  <ul>
                    @for (subtask of detail.subtasks; track subtask.id) {
                      <li>
                        <button type="button" class="task-reference" (click)="openTaskReference(subtask)">
                          <strong>#{{ subtask.id }} {{ subtask.title || 'Untitled task' }}</strong>
                          <span>{{ taskReferenceMeta(subtask) }}</span>
                        </button>
                      </li>
                    }
                  </ul>
                }
              </section>

              <section class="section" aria-label="Recent messages">
                <span class="section-title">Recent messages@if (selectedTaskMessageCount() > 0) { · {{ selectedTaskMessageCount() }}}</span>
                @if ((detail.recent_messages ?? []).length === 0) {
                  <p class="state">No recent messages</p>
                } @else {
                  @if (selectedTaskMessageCount() >= messageWindowLimit) {
                    <p class="state">Showing the latest {{ messageWindowLimit }} messages.</p>
                  }
                  <ul class="recent-messages">
                    @for (message of detail.recent_messages; track message.id) {
                      <li>
                        <button type="button" class="message-reference" (click)="openMessage(message)">
                          <strong>{{ messageTitle(message) }}</strong>
                          <span>
                            {{ messageMeta(message) }}
                            @if (message.created_at) {
                              · <den-local-time [value]="message.created_at" />
                            }
                          </span>
                        </button>
                        <den-artifact-evidence [items]="artifactEvidenceItems(artifactRefsForMessage(message))" />
                      </li>
                    }
                  </ul>
                }
              </section>
            </div>
            }
          }
        }
      </article>

      @if (selectedThreadMessage(); as message) {
        <div class="message-overlay-backdrop" role="presentation" (click)="closeThreadMessage()">
          <section
            class="message-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="Task message"
            (click)="$event.stopPropagation()"
          >
            <header class="message-overlay-head">
              <div class="message-overlay-title">
                <strong>{{ messageIntent(message) }}</strong>
                <span class="meta">{{ threadMessageContext(message) }}</span>
                @if (message.created_at) {
                  <span class="meta"><den-local-time [value]="message.created_at" /></span>
                }
              </div>
              <button type="button" aria-label="Close message details" (click)="closeThreadMessage()">Close</button>
            </header>
            <div class="message-overlay-body">
              <p class="message-body">{{ message.content || message.summary || '(no content)' }}</p>
              <den-artifact-evidence [items]="artifactEvidenceItems(artifactRefsForMessage(message))" />
            </div>
          </section>
        </div>
      }

      <den-markdown-editor-dialog
        title="Edit Description"
        [open]="descriptionEditorOpen()"
        [value]="descriptionDraft()"
        (cancel)="closeDescriptionEditor()"
        (done)="saveDescription($event)"
      />
    </section>
  `,
})
export class TaskCockpitComponent {
  private readonly workspace = inject(WORKSPACE_STORE);
  private readonly taskStore = inject(TASKS_STORE);
  private readonly artifacts = inject(ARTIFACTS_STORE);
  private readonly hotkeys = inject(DEN_HOTKEY);
  private readonly clock = inject(DEN_CLOCK);
  private loadedProjectId: string | null = null;
  private keepDetailPaneForProjectChange = false;

  protected readonly filters = filterOptions;
  protected readonly sortOptions = sortOptions;
  protected readonly selectedProjectId = this.workspace.selectedProjectId;
  protected readonly selectedProject = this.workspace.selectedProject;
  protected readonly tasks = this.taskStore.tasks;
  protected readonly selectedTask = this.taskStore.selectedTask;
  protected readonly rows = this.taskStore.rows;
  protected readonly query = this.taskStore.query;
  protected readonly sortMode = this.taskStore.sortMode;
  protected readonly flat = this.taskStore.flat;
  protected readonly statuses = editableStatuses;
  protected readonly descriptionEditorOpen = signal(false);
  protected readonly descriptionDraft = signal('');
  protected readonly editError = signal<string | null>(null);
  protected readonly acceptanceComposerOpen = signal(false);
  protected readonly acceptanceLifecycle = signal<DenHumanAcceptanceLifecycleEffect>('complete_task');
  protected readonly acceptanceIdempotencyKey = signal('');
  protected readonly acceptanceError = signal<string | null>(null);
  protected readonly manualReviewIdempotencyKey = signal('');
  protected readonly mobilePane = signal<MobilePane>('list');
  protected readonly selectedThreadMessage = signal<DenMessage | null>(null);
  protected readonly messageWindowLimit = taskMessagesFetchLimit;
  protected readonly selectedTaskMessageCount = computed(
    () => stateValue(this.selectedTask())?.recent_messages?.length ?? 0,
  );
  protected readonly tasksError = computed(() => {
    const state = this.tasks();
    return state.kind === 'error' ? state.error : null;
  });
  protected readonly selectedTaskError = computed(() => {
    const state = this.selectedTask();
    return state.kind === 'error' ? state.error : null;
  });
  protected readonly selectedTaskDetail = computed(() => stateValue(this.selectedTask()) ?? null);
  protected readonly selectedTaskId = computed(() => stateValue(this.selectedTask())?.task.id ?? null);
  protected readonly filterValue = computed(() => this.filters.find((option) => option.filter === this.taskStore.filter())?.value ?? 'active');
  protected readonly acceptanceSubmitting = computed(() => this.taskStore.humanAcceptanceResult().kind === 'loading');
  protected readonly acceptanceResult = computed(() => stateValue(this.taskStore.humanAcceptanceResult()) ?? null);
  protected readonly manualReviewCapabilityState = this.taskStore.manualReviewCapability;
  protected readonly manualReviewCapabilityValue = computed(() => stateValue(this.manualReviewCapabilityState()) ?? null);
  protected readonly manualReviewResult = this.taskStore.manualReviewResult;
  protected readonly manualReviewReceipt = computed(() => stateValue(this.manualReviewResult()) ?? null);
  protected readonly manualReviewSubmitting = computed(() => this.manualReviewResult().kind === 'loading');
  protected readonly manualReviewCapabilityError = computed(() => {
    const state = this.manualReviewCapabilityState();
    return state.kind === 'error' ? state.error : null;
  });
  protected readonly manualReviewError = computed(() => {
    const state = this.manualReviewResult();
    return state.kind === 'error' ? state.error : null;
  });
  protected readonly taskReadOnly = computed(() => this.selectedProject()?.visibility === 'archived');

  private manualReviewTarget = '';

  private readonly projectRefreshEffect = effect(() => {
    const projectId = this.selectedProjectId();
    if (!projectId || projectId === this.loadedProjectId) return;
    this.loadedProjectId = projectId;
    if (this.keepDetailPaneForProjectChange) {
      this.keepDetailPaneForProjectChange = false;
    } else {
      this.mobilePane.set('list');
    }
    queueMicrotask(() => void this.taskStore.refresh(projectId));
  });

  private readonly quietRefreshEffect = effect((onCleanup) => {
    const projectId = this.selectedProjectId();
    if (!projectId) return;
    let stopped = false;
    let timer: number | null = null;
    const schedule = (): void => {
      timer = this.clock.setTimeout(() => {
        if (stopped) return;
        void this.taskStore.refresh(projectId, { quiet: true }).finally(() => {
          if (!stopped) schedule();
        });
      }, taskListQuietRefreshMs);
    };
    schedule();
    onCleanup(() => {
      stopped = true;
      if (timer !== null) this.clock.clearTimeout(timer);
    });
  });

  private readonly autoSelectEffect = effect(() => {
    const projectId = this.selectedProjectId();
    const firstTaskId = this.rows()[0]?.task.id;
    if (!projectId || firstTaskId === undefined || this.selectedTaskId() !== null) return;
    queueMicrotask(() => void this.taskStore.selectTask(projectId, firstTaskId));
  });

  private readonly artifactLoadEffect = effect(() => {
    for (const message of this.selectedTaskDetail()?.recent_messages ?? []) {
      for (const ref of this.artifactRefsForMessage(message)) void this.artifacts.load(ref.ref);
    }
  });

  private readonly manualReviewSelectionEffect = effect(() => {
    const detail = this.selectedTaskDetail();
    const projectId = detail?.task.project_id ?? this.selectedProjectId();
    const target = detail && projectId
      ? `${projectId}:${detail.task.id}:${detail.task.status ?? ''}`
      : '';
    if (target === this.manualReviewTarget) return;
    this.manualReviewTarget = target;
    this.manualReviewIdempotencyKey.set('');
  });

  private readonly messageOverlayEscapeEffect = effect((onCleanup) => {
    if (this.selectedThreadMessage() === null) return;
    const unbind = this.hotkeys.bind({ key: 'Escape', handler: () => this.closeThreadMessage() });
    onCleanup(() => unbind());
  });

  protected setQuery(event: Event): void {
    const target = event.target;
    if (target instanceof HTMLInputElement) this.taskStore.setQuery(target.value);
  }

  protected setFilter(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLSelectElement)) return;
    const option = this.filters.find((filterOption) => filterOption.value === target.value);
    this.taskStore.setFilter(option ? option.filter : 'active');
  }

  protected setSortMode(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLSelectElement)) return;
    const option = this.sortOptions.find((sortOption) => sortOption.value === target.value);
    if (option) this.taskStore.setSortMode(option.value);
  }

  protected setFlat(event: Event): void {
    const target = event.target;
    if (target instanceof HTMLInputElement) this.taskStore.setFlat(target.checked);
  }

  protected selectTask(task: DenTaskSummary): void {
    const projectId = task.project_id ?? this.selectedProjectId();
    if (projectId) void this.taskStore.selectTask(projectId, task.id);
    this.mobilePane.set('detail');
  }

  protected openTaskReference(task: DenTaskSummary): void {
    const projectId = task.project_id ?? this.selectedProjectId();
    if (!projectId) return;
    if (projectId !== this.selectedProjectId()) {
      this.keepDetailPaneForProjectChange = true;
      this.workspace.selectProject(projectId);
    }
    void this.taskStore.selectTask(projectId, task.id);
    this.mobilePane.set('detail');
  }

  /** Shows a project's handle in place of its id. */
  protected projectHandle(projectId: string | null | undefined): string {
    return projectId ? this.workspace.handleFor(projectId) : '';
  }

  protected taskReferenceMeta(task: DenTaskSummary): string {
    const projectId = task.project_id;
    const projectText = projectId && projectId !== this.selectedProjectId() ? `${this.projectHandle(projectId)} · ` : '';
    return `${projectText}${task.status || 'unknown'}`;
  }

  protected showTaskList(): void {
    this.mobilePane.set('list');
  }

  protected changeStatus(event: Event, detail: DenTaskDetail): void {
    const target = event.target;
    const projectId = detail.task.project_id ?? this.selectedProjectId();
    if (!(target instanceof HTMLSelectElement) || !projectId || !target.value || target.value === detail.task.status) return;
    void this.taskStore.updateTaskStatus(projectId, detail.task.id, target.value).then((result) => {
      this.editError.set(result.ok ? null : this.errorText(result.error));
    });
  }

  protected openDescriptionEditor(detail: DenTaskDetail): void {
    this.descriptionDraft.set(detail.task.description ?? '');
    this.descriptionEditorOpen.set(true);
  }

  protected closeDescriptionEditor(): void {
    this.descriptionEditorOpen.set(false);
  }

  protected saveDescription(description: string): void {
    const detail = this.selectedTaskDetail();
    const projectId = detail?.task.project_id ?? this.selectedProjectId();
    if (!detail || !projectId) return;
    void this.taskStore.updateTaskDescription(projectId, detail.task.id, description).then((result) => {
      this.editError.set(result.ok ? null : this.errorText(result.error));
      if (result.ok) this.descriptionEditorOpen.set(false);
    });
  }

  protected openAcceptanceComposer(detail: DenTaskDetail): void {
    this.taskStore.clearHumanAcceptanceResult();
    this.acceptanceError.set(null);
    this.acceptanceLifecycle.set('complete_task');
    this.acceptanceIdempotencyKey.set(`den-web:${detail.task.id}:human-acceptance:${this.clock.now().getTime()}`);
    this.acceptanceComposerOpen.set(true);
  }

  protected closeAcceptanceComposer(): void {
    this.acceptanceComposerOpen.set(false);
    this.acceptanceError.set(null);
  }

  protected changeAcceptanceLifecycle(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLSelectElement)) return;
    if (target.value === 'record_only' || target.value === 'complete_task' || target.value === 'complete_task_and_parent') {
      this.acceptanceLifecycle.set(target.value);
    }
  }

  protected acceptanceEffectSummary(detail: DenTaskDetail): string {
    switch (this.acceptanceLifecycle()) {
      case 'complete_task':
        return `record the acceptance and request completion of task #${detail.task.id}.`;
      case 'complete_task_and_parent':
        return detail.task.parent_id
          ? `record the acceptance and request completion of task #${detail.task.id} plus eligible parent #${detail.task.parent_id}. The service decides eligibility.`
          : `record the acceptance and request task completion; this task has no parent, so the service will reject parent completion.`;
      default:
        return `record the acceptance only; task #${detail.task.id} and its parent will not change status.`;
    }
  }

  protected submitHumanAcceptance(
    event: Event,
    detail: DenTaskDetail,
    reviewerIdentity: string,
    rationale: string,
    reviewedRevision: string,
    reviewedBuild: string,
    reviewedEnvironment: string,
    evidenceText: string,
    lifecycleEffect: string,
  ): void {
    event.preventDefault();
    const projectId = detail.task.project_id ?? this.selectedProjectId();
    if (!projectId || this.taskReadOnly() || this.acceptanceSubmitting()) return;
    const lifecycle = lifecycleEffect === 'complete_task' || lifecycleEffect === 'complete_task_and_parent'
      ? lifecycleEffect
      : 'record_only';
    const build = reviewedBuild.trim();
    const environment = reviewedEnvironment.trim();
    const revision = reviewedRevision.trim();
    const result = this.taskStore.recordHumanAcceptance(projectId, detail.task.id, {
      reviewer_identity: reviewerIdentity.trim(),
      verdict: 'looks_good',
      rationale: rationale.trim(),
      ...(revision ? { reviewed_revision: revision } : {}),
      ...(build ? { reviewed_build: build } : {}),
      ...(environment ? { reviewed_environment: environment } : {}),
      evidence_links: evidenceText.split('\n').map((link) => link.trim()).filter(Boolean),
      lifecycle_effect: lifecycle,
      idempotency_key: this.acceptanceIdempotencyKey(),
      ...(revision && detail.task.updated_at ? { expected_task_updated_at: detail.task.updated_at } : {}),
    });
    void result.then((response) => {
      this.acceptanceError.set(response.ok ? null : this.errorText(response.error));
      if (response.ok) this.acceptanceComposerOpen.set(false);
    });
  }

  protected manualReviewActionVisible(detail: DenTaskDetail): boolean {
    return detail.task.status === 'review'
      && !this.taskReadOnly()
      && this.manualReviewCapabilityState().kind === 'data'
      && this.manualReviewCapabilityValue()?.eligible === true;
  }

  protected manualReviewStatusVisible(detail: DenTaskDetail): boolean {
    return detail.task.status === 'review' && !this.taskReadOnly();
  }

  protected manualReviewButtonLabel(): string {
    const backendLabel = this.manualReviewCapabilityValue()?.label?.trim();
    if (backendLabel) return backendLabel;
    return this.manualReviewCapabilityValue()?.mode === 'exact'
      ? 'Send to review queue'
      : 'Request best-effort review';
  }

  protected retryManualReviewCapability(detail: DenTaskDetail): void {
    const projectId = detail.task.project_id ?? this.selectedProjectId();
    if (!projectId || this.taskReadOnly() || detail.task.status !== 'review' || this.manualReviewCapabilityState().kind === 'loading') return;
    void this.taskStore.refreshManualReviewCapability(projectId, detail.task.id);
  }

  protected requestManualReview(detail: DenTaskDetail): void {
    const projectId = detail.task.project_id ?? this.selectedProjectId();
    const capability = this.manualReviewCapabilityValue();
    if (!projectId || this.taskReadOnly() || detail.task.status !== 'review' || !capability?.eligible || this.manualReviewSubmitting()) return;

    let idempotencyKey = this.manualReviewIdempotencyKey();
    if (!idempotencyKey) {
      idempotencyKey = `den-web:${projectId}:${detail.task.id}:manual-review:${this.clock.now().getTime()}`;
      this.manualReviewIdempotencyKey.set(idempotencyKey);
    }
    void this.taskStore.submitManualReview(projectId, detail.task.id, idempotencyKey);
  }

  protected manualReviewModeLabel(mode: DenManualReviewReceipt['mode']): string {
    return mode === 'exact' ? 'Exact revision' : 'Best-effort current main';
  }

  protected lifecycleLabel(effect: DenHumanAcceptanceReview['lifecycle_effect']): string {
    return effect.replace(/_/g, ' ');
  }

  protected statusLabel(status: string): string {
    return status.replace(/_/g, ' ');
  }

  protected statusIconClass(status: string | null | undefined): string {
    switch (status) {
      case 'backlog':
      case 'planned':
        return 'status-icon status-icon--planned';
      case 'in_progress':
        return 'status-icon status-icon--in-progress';
      case 'review':
        return 'status-icon status-icon--review';
      case 'blocked':
        return 'status-icon status-icon--blocked';
      case 'done':
        return 'status-icon status-icon--done';
      case 'cancelled':
        return 'status-icon status-icon--cancelled';
      default:
        return 'status-icon status-icon--unknown';
    }
  }

  protected statusIcon(status: string | null | undefined): string {
    switch (status) {
      case 'backlog':
      case 'planned':
        return '○';
      case 'in_progress':
        return '●';
      case 'review':
        return '◆';
      case 'blocked':
        return '■';
      case 'done':
        return '✓';
      case 'cancelled':
        return '×';
      default:
        return '?';
    }
  }

  protected openMessage(message: DenMessage): void {
    this.selectedThreadMessage.set(message);
  }

  protected closeThreadMessage(): void {
    this.selectedThreadMessage.set(null);
  }

  protected messageIntent(message: DenMessage): string {
    return messageIntentLabel(message.intent);
  }

  protected threadMessageContext(message: DenMessage): string {
    const projectId = message.project_id ?? this.selectedProjectId();
    const projectText = projectId ? this.projectHandle(projectId) : 'unknown project';
    return `Task #${message.task_id ?? '?'} · ${projectText} · ${this.messageMeta(message)}`;
  }

  protected messageTitle(message: DenMessage): string {
    const body = (message.content ?? message.summary ?? '').replace(/\s+/g, ' ').trim();
    return body.length > 120 ? `${body.slice(0, 117)}...` : body || 'Message';
  }

  protected messageMeta(message: DenMessage): string {
    const sender = message.sender ?? 'unknown';
    const intent = message.intent ? ` · ${message.intent.replace(/_/g, ' ')}` : '';
    return `${sender}${intent}`;
  }

  protected artifactRefsForMessage(message: DenMessage): readonly ArtifactReference[] {
    return extractArtifactReferences(message.metadata);
  }

  protected artifactEvidenceItems(refs: readonly ArtifactReference[]): readonly ArtifactEvidenceItem[] {
    return refs.map((ref) => {
      const state = this.artifacts.stateFor(ref.ref);
      const metadata = stateValue(state) ?? null;
      return {
        ref: ref.ref,
        label: artifactDisplayName(ref, metadata),
        status: state.kind === 'error' ? 'error' : metadata ? 'ready' : 'loading',
        contentUrl: metadata ? this.artifacts.contentUrl(metadata) : null,
        error: state.kind === 'error' ? state.error.message : null,
        mimeType: metadata?.mime_type ?? ref.mimeType,
        byteCount: metadata ? formatArtifactByteCount(metadata.byte_count) : null,
        dimensions: metadata ? artifactDimensions(metadata) : null,
        sha256: metadata?.sha256 ?? null,
        sensitive: metadata?.sensitive ?? ref.sensitive ?? false,
        retention: metadata ? artifactRetentionLabel(metadata) : null,
      };
    });
  }

  protected errorText(error: { readonly kind: string; readonly message: string } | null): string {
    if (!error) return 'unknown: Unable to load';
    return `${error.kind}: ${error.message}`;
  }

}
