// Homey's wheel can report several stops during one swipe. Only the final stop
// may recall a file, even if the device queue is busy when the delay expires.
export class SceneWheel {
  private current?: symbol;
  private timer?: NodeJS.Timeout;
  private listeners: Array<{ resolve: () => void; reject: (error: unknown) => void }> = [];

  get pending() {
    return this.current !== undefined;
  }

  cancel() {
    clearTimeout(this.timer);
    this.current = undefined;
    for (const listener of this.listeners.splice(0)) listener.resolve();
  }

  select(file: string, play: (stillSelected: () => boolean) => Promise<void>) {
    clearTimeout(this.timer);
    const token = Symbol();
    this.current = token;
    const stillSelected = () => this.current === token;
    // Homey echoes each value when its listener resolves. Finish the whole
    // swipe together, in input order, instead of echoing stops mid-scroll.
    return new Promise<void>((resolve, reject) => {
      this.listeners.push({ resolve, reject });
      this.timer = setTimeout(async () => {
        try {
          if (file && file !== 'none') await play(stillSelected);
          if (stillSelected()) this.cancel();
        } catch (error) {
          if (!stillSelected()) return;
          this.current = undefined;
          for (const listener of this.listeners.splice(0)) listener.reject(error);
        }
      }, 850);
    });
  }
}
