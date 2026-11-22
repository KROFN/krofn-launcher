// Minimal type declarations for @xmcl/task@4.1.0, which ships no .d.ts.
// Extracted from the bundled dist/index.js implementation (BaseTask class).

declare module "@xmcl/task" {
  export enum TaskState {
    Idle = 0,
    Running = 1,
    Cancelled = 2,
    Paused = 3,
    Succeed = 4,
    Failed = 5,
  }

  export class CancelledError extends Error {
    constructor();
  }

  export interface TaskContext {
    onStart?(task: Task<unknown>): void;
    onUpdate?(task: Task<unknown>, chunkSize: number): void;
    onFailed?(task: Task<unknown>, error: unknown): void;
    onSucceed?(task: Task<unknown>, result: unknown): void;
    onPaused?(task: Task<unknown>): void;
    onResumed?(task: Task<unknown>): void;
    onCancelled?(task: Task<unknown>): void;
  }

  export class Task<T> {
    readonly id: number;
    readonly path: string;
    readonly progress: number;
    readonly total: number;
    readonly from: number;
    readonly to: number;
    readonly state: TaskState;
    readonly name: string;
    readonly isCancelled: boolean;
    readonly isPaused: boolean;
    readonly isDone: boolean;
    readonly isRunning: boolean;
    setName(name: string, param?: Record<string, unknown>): this;
    get(): T | undefined;
    startAndWait(context?: TaskContext, parent?: Task<unknown>): Promise<T>;
    wait(): Promise<T>;
    update(chunkSize: number): void;
    map<R>(transform: (result: T) => R): Task<R>;
    async cancel(timeout?: number): Promise<void>;
    async pause(): Promise<void>;
    async resume(): Promise<void>;
  }
}
