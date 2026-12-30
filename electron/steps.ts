// A request is a row of steps, one after the other. A step can stop and wait for you (a Yes, a choice); resume goes on from there.
// Only in memory: a question that waits does not survive a restart.

type Go<S> = {
  inputData: S;
  /** Your answer, when this step waited for one. */
  resumeData?: any;
  /** What the step gave to suspend() before that. */
  suspendData?: any;
  /** return suspend({...}): wait here. */
  suspend(data: object): S;
};
export type Step<S> = { id: string; execute(go: Go<S>): Promise<S> };
/** step: the one that waits. */
export type Result = { status: 'success' | 'canceled' } | { status: 'suspended'; step: string } | { status: 'failed'; error: Error };

export class Run<S> {
  private at = 0;
  private over = false;
  private waits: { state: S; data: object } | null = null;

  constructor(private steps: Step<S>[]) {}

  start(state: S): Promise<Result> {
    return this.go(state);
  }

  /** Goes on with the step that waits. Nothing waits (answered twice, or stopped): nothing happens. */
  async resume(answer: unknown): Promise<Result> {
    const w = this.waits;
    this.waits = null;
    return w ? this.go(w.state, answer, w.data) : { status: 'canceled' };
  }

  /** The step that runs now ends by its own abort signal; no other one starts. */
  cancel() {
    this.over = true;
    this.waits = null;
  }

  private async go(state: S, resumeData?: unknown, suspendData?: object): Promise<Result> {
    try {
      for (; this.at < this.steps.length; this.at++) {
        if (this.over) return { status: 'canceled' };
        const step = this.steps[this.at];
        let data: object | null = null;
        const out = await step.execute({ inputData: state, resumeData, suspendData, suspend: (d) => ((data = d), state) });
        if (this.over) return { status: 'canceled' };
        if (data) {
          this.waits = { state, data };
          return { status: 'suspended', step: step.id };
        }
        state = out;
        resumeData = suspendData = undefined;
      }
      return { status: 'success' };
    } catch (e) {
      return this.over ? { status: 'canceled' } : { status: 'failed', error: e instanceof Error ? e : new Error(String(e)) };
    }
  }
}
