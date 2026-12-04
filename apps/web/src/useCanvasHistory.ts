import { useEffect, useRef, useState } from 'react';
import type { Canvas } from './codeMapModel';

const LIMIT = 200, MERGE_MS = 1000;

/**
 * Canvas state with undo/redo. Every change goes through `update`; changes sharing a `group` merge into one step
 * (a `gesture-*` group for a whole drag or resize, any other group while edits keep coming within a second, e.g. typing).
 */
export function useCanvasHistory(initial: Canvas, onChange: (canvas: Canvas) => void) {
  const [canvas, setCanvas] = useState(initial);
  const current = useRef(initial), stack = useRef({ past: [] as Canvas[], future: [] as Canvas[], group: '', at: 0 });
  const commit = (next: Canvas, group = '') => {
    const prev = current.current, h = stack.current, now = Date.now();
    if (next === prev) return;
    if (!(group && group === h.group && (group.startsWith('gesture') || now - h.at < MERGE_MS))) { h.past.push(prev); if (h.past.length > LIMIT) h.past.shift(); }
    h.future = []; h.group = group; h.at = now;
    current.current = next; setCanvas(next);
  };
  const travel = (from: Canvas[], to: Canvas[]) => { const target = from.pop(); if (!target) return false; to.push(current.current); stack.current.group = ''; current.current = target; setCanvas(target); return true; };
  useEffect(() => { if (canvas !== initial) onChange(canvas); }, [canvas]);
  return {
    canvas,
    /** Latest canvas, also inside handlers that run before React re-renders. */
    get: () => current.current,
    commit,
    update: (fn: (value: Canvas) => Canvas, group = '') => commit(fn(current.current), group),
    undo: () => travel(stack.current.past, stack.current.future),
    redo: () => travel(stack.current.future, stack.current.past),
    canUndo: stack.current.past.length > 0,
    canRedo: stack.current.future.length > 0
  };
}
