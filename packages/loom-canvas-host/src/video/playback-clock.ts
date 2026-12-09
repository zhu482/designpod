import { clampNumber, roundTime } from "./engine";

export type TimeListener = (time: number, playing: boolean) => void;
export type PlayingListener = (playing: boolean) => void;

export class PlaybackClock {
  private currentTime = 0;
  private playing = false;
  private duration = 0;
  private fps = 30;
  private muted = false;
  private rafId: number | null = null;
  private lastTickWallTime = 0;
  private timeListeners = new Set<TimeListener>();
  private stateListeners = new Set<PlayingListener>();

  getTime(): number {
    return this.currentTime;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  isMuted(): boolean {
    return this.muted;
  }

  getDuration(): number {
    return this.duration;
  }

  setMeta(meta: { duration: number; fps: number }): void {
    const nextDuration = Math.max(0, meta.duration);
    const nextFps = Math.max(1, meta.fps);
    if (nextDuration === this.duration && nextFps === this.fps) return;
    this.duration = nextDuration;
    this.fps = nextFps;
    if (this.currentTime > this.duration) {
      this.seek(this.duration);
    } else {
      this.emitTime();
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.emitTime();
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  play(): void {
    if (this.duration <= 0) return;
    if (this.currentTime >= this.duration - 0.01) {
      this.currentTime = 0;
    }
    if (this.playing) return;
    this.playing = true;
    this.lastTickWallTime = performance.now();
    this.emitState();
    this.emitTime();
    this.scheduleFrame();
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.emitState();
    this.emitTime();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(time: number): void {
    const next = roundTime(clampNumber(time, 0, Math.max(0, this.duration)));
    this.currentTime = next;
    this.lastTickWallTime = performance.now();
    this.emitTime();
  }

  stepFrame(deltaFrames: number): void {
    this.pause();
    const step = deltaFrames / Math.max(1, this.fps);
    this.seek(this.currentTime + step);
  }

  jumpStart(): void {
    this.pause();
    this.seek(0);
  }

  jumpEnd(): void {
    this.pause();
    this.seek(this.duration);
  }

  subscribeTime(listener: TimeListener): () => void {
    this.timeListeners.add(listener);
    listener(this.currentTime, this.playing);
    return () => {
      this.timeListeners.delete(listener);
    };
  }

  subscribeState(listener: PlayingListener): () => void {
    this.stateListeners.add(listener);
    listener(this.playing);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  private scheduleFrame(): void {
    if (!this.playing) return;
    this.rafId = requestAnimationFrame((now) => {
      if (!this.playing) return;
      const dt = Math.min(0.1, Math.max(0, (now - this.lastTickWallTime) / 1000));
      this.lastTickWallTime = now;
      const next = this.currentTime + dt;
      if (next >= this.duration) {
        this.currentTime = this.duration;
        this.pause();
        return;
      }
      this.currentTime = next;
      this.emitTime();
      this.scheduleFrame();
    });
  }

  private emitTime(): void {
    for (const listener of this.timeListeners) {
      listener(this.currentTime, this.playing);
    }
  }

  private emitState(): void {
    for (const listener of this.stateListeners) {
      listener(this.playing);
    }
  }

  dispose(): void {
    this.pause();
    this.timeListeners.clear();
    this.stateListeners.clear();
  }
}

export function formatTimecode(seconds: number): string {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  const hundredths = Math.floor((clamped - Math.floor(clamped)) * 100);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(hundredths).padStart(2, "0")}`;
}
