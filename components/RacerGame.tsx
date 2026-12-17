'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { GamePhase, RaceResult, formatTime } from '@/lib/game/types';
import { HudStats, RaceGame } from '@/lib/game/engine';

export default function RacerGame() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const gameRef = useRef<RaceGame | null>(null);

  const posRef = useRef<HTMLSpanElement | null>(null);
  const posTotalRef = useRef<HTMLSpanElement | null>(null);
  const lapRef = useRef<HTMLSpanElement | null>(null);
  const timerRef = useRef<HTMLSpanElement | null>(null);
  const bestRef = useRef<HTMLSpanElement | null>(null);
  const lastRef = useRef<HTMLSpanElement | null>(null);
  const speedRef = useRef<HTMLSpanElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const driftRef = useRef<HTMLDivElement | null>(null);
  const toastRef = useRef<HTMLDivElement | null>(null);

  const [phase, setPhase] = useState<GamePhase>('idle');
  const [results, setResults] = useState<RaceResult[] | null>(null);
  const [countdown, setCountdown] = useState(0);
  const [touchUI, setTouchUI] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [storedBest, setStoredBest] = useState<number | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem('apex-racer:best-lap');
      if (raw) setStoredBest(Number(raw));
    } catch {
      /* ignore */
    }
  }, []);

  const showToast = useCallback((text: string) => {
    const el = toastRef.current;
    if (!el) return;
    el.textContent = text;
    el.classList.remove('toast-show');
    // force reflow so the animation can restart
    void el.offsetWidth;
    el.classList.add('toast-show');
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    setTouchUI(
      typeof window !== 'undefined' &&
        (window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 900)
    );

    const game = new RaceGame(canvas, {
      onStats: (s: HudStats) => {
        if (posRef.current) posRef.current.textContent = String(s.position);
        if (posTotalRef.current) posTotalRef.current.textContent = String(s.totalCars);
        if (lapRef.current) lapRef.current.textContent = `${s.lap}/${s.totalLaps}`;
        if (timerRef.current) timerRef.current.textContent = formatTime(s.lapTime);
        if (bestRef.current) bestRef.current.textContent = formatTime(s.bestLap);
        if (lastRef.current) lastRef.current.textContent = formatTime(s.lastLap);
        if (speedRef.current) speedRef.current.textContent = String(Math.round(s.speed));
        if (barRef.current) barRef.current.style.transform = `scaleX(${s.revs.toFixed(3)})`;
        if (driftRef.current) driftRef.current.classList.toggle('on', s.drifting);
        setCountdown((prev) => {
          const next = Math.ceil(s.countdown);
          return next === prev ? prev : next;
        });
      },
      onPhase: (p) => setPhase(p),
      onFinish: (r) => setResults(r),
      onLap: (lap, time, best) => {
        showToast(`LAP ${lap} · ${formatTime(time)}${best ? ' · BEST' : ''}`);
      },
    });

    gameRef.current = game;
    game.attachInput();

    const onResize = () => game.resize();
    window.addEventListener('resize', onResize);
    const ro = new ResizeObserver(() => game.resize());
    ro.observe(canvas);

    return () => {
      window.removeEventListener('resize', onResize);
      ro.disconnect();
      game.stop();
      gameRef.current = null;
    };
  }, [showToast]);

  const start = () => {
    setResults(null);
    gameRef.current?.audio.start();
    gameRef.current?.startRace();
  };

  const touchHandlers = (key: 'left' | 'right' | 'gas' | 'brake' | 'handbrake') => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      (e.currentTarget as HTMLButtonElement).setPointerCapture?.(e.pointerId);
      gameRef.current?.setTouch({ [key]: true } as never);
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      gameRef.current?.setTouch({ [key]: false } as never);
    },
    onPointerCancel: () => gameRef.current?.setTouch({ [key]: false } as never),
    onPointerLeave: () => gameRef.current?.setTouch({ [key]: false } as never),
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });

  const toggleSound = () => {
    setSoundOn((prev) => {
      gameRef.current?.audio.setEnabled(!prev);
      return !prev;
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyM') toggleSound();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="game-root" data-phase={phase}>
      <canvas ref={canvasRef} className="game-canvas" />

      {/* ---------- HUD ---------- */}
      <div className="hud hud-top">
        <div className="panel panel-pos">
          <span className="label">POS</span>
          <div className="pos-row">
            <span ref={posRef} className="pos-num">
              6
            </span>
            <span className="pos-of">
              /<span ref={posTotalRef}>6</span>
            </span>
          </div>
        </div>

        <div className="panel panel-lap">
          <span className="label">LAP</span>
          <span ref={lapRef} className="lap-num">
            1/4
          </span>
        </div>

        <div className="panel panel-time">
          <span className="label">LAP TIME</span>
          <span ref={timerRef} className="time-num">
            0:00.000
          </span>
          <div className="time-sub">
            <span>
              <em>BEST</em>
              <span ref={bestRef}>--:--.---</span>
            </span>
            <span>
              <em>LAST</em>
              <span ref={lastRef}>--:--.---</span>
            </span>
          </div>
        </div>

        <button className="sound-toggle" onClick={toggleSound} aria-label="Toggle sound">
          {soundOn ? '🔊' : '🔇'}
        </button>
      </div>

      <div className="hud hud-bottom">
        <div ref={driftRef} className="drift-tag">
          DRIFT
        </div>
        <div className="speed-block">
          <span ref={speedRef} className="speed-num">
            0
          </span>
          <span className="speed-unit">km/h</span>
        </div>
        <div className="speed-bar">
          <div ref={barRef} className="speed-bar-fill" />
        </div>
      </div>

      <div ref={toastRef} className="toast" />

      {/* ---------- touch controls ---------- */}
      {touchUI && phase === 'racing' && (
        <>
          <div className="touch touch-left">
            <button className="tbtn" {...touchHandlers('left')} aria-label="Steer left">
              ◀
            </button>
            <button className="tbtn" {...touchHandlers('right')} aria-label="Steer right">
              ▶
            </button>
          </div>
          <div className="touch touch-right">
            <button className="tbtn tbtn-brake" {...touchHandlers('brake')} aria-label="Brake">
              ▼
            </button>
            <button className="tbtn tbtn-gas" {...touchHandlers('gas')} aria-label="Accelerate">
              ▲
            </button>
          </div>
          <button className="tbtn tbtn-drift" {...touchHandlers('handbrake')}>
            DRIFT
          </button>
        </>
      )}

      {/* ---------- countdown ---------- */}
      {phase === 'countdown' && countdown > 0 && (
        <div className="countdown" key={countdown}>
          {countdown > 3 ? 'READY' : countdown === 0 ? 'GO' : countdown}
        </div>
      )}

      {/* ---------- start screen ---------- */}
      {phase === 'idle' && (
        <div className="overlay">
          <div className="card">
            <div className="eyebrow">TOP-DOWN ARCADE RACER</div>
            <h1 className="title">
              APEX<span>GP</span>
            </h1>
            <p className="sub">
              Four laps. Five rivals. One very tight hairpin.
            </p>

            <div className="controls">
              <div>
                <kbd>↑</kbd>
                <kbd>W</kbd>
                <span>Accelerate</span>
              </div>
              <div>
                <kbd>↓</kbd>
                <kbd>S</kbd>
                <span>Brake / reverse</span>
              </div>
              <div>
                <kbd>←</kbd>
                <kbd>→</kbd>
                <span>Steer</span>
              </div>
              <div>
                <kbd>SPACE</kbd>
                <span>Handbrake drift</span>
              </div>
            </div>

            <button className="start-btn" onClick={start}>
              START RACE
            </button>
            {storedBest != null && (
              <div className="best-line">
                <span>YOUR BEST LAP</span>
                <strong>{formatTime(storedBest)}</strong>
              </div>
            )}
            <div className="hint">or press Enter</div>
          </div>
        </div>
      )}

      {/* ---------- results ---------- */}
      {phase === 'finished' && results && (
        <div className="overlay">
          <div className="card card-results">
            <div className="eyebrow">RACE COMPLETE</div>
            <h2 className="finish-pos">
              P{results.find((r) => r.isPlayer)?.position}
              <span>of {results.length}</span>
            </h2>
            <table className="results">
              <thead>
                <tr>
                  <th />
                  <th>DRIVER</th>
                  <th className="r-time">TIME</th>
                  <th className="r-best">BEST LAP</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.name} className={r.isPlayer ? 'me' : ''}>
                    <td className="r-pos">{r.position}</td>
                    <td className="r-name">
                      <i style={{ background: r.color }} />
                      {r.name}
                    </td>
                    <td className="r-time">{r.time ? formatTime(r.time) : '—'}</td>
                    <td className="r-best">{r.bestLap ? formatTime(r.bestLap) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button className="start-btn" onClick={start}>
              RACE AGAIN
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
