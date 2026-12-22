'use client';

import { useCallback, useRef, useState } from 'react';

interface AddModuleRowProps {
  isAdding: boolean;
  /** Rejects when the module was not saved; the caller reports the error. */
  onAdd: (name: string) => Promise<unknown>;
  onCancel: () => void;
}

export function AddModuleRow({ isAdding, onAdd, onCancel }: AddModuleRowProps) {
  const [name, setName] = useState('');
  const trimmedName = name.trim();
  // Set at once, so a double Enter adds one module.
  const isCommitting = useRef(false);
  const inputRef = useCallback((node: HTMLInputElement | null) => {
    node?.focus();
  }, []);

  function cancel() {
    if (isCommitting.current) return;
    setName('');
    onCancel();
  }

  async function commit() {
    if (!trimmedName || isAdding || isCommitting.current) return;
    isCommitting.current = true;
    try {
      await onAdd(trimmedName);
      setName('');
    } catch {
      // The name stays, so Enter tries again.
    } finally {
      isCommitting.current = false;
    }
  }

  return (
    <div className="flex items-center gap-2 border-border border-t px-4 py-2">
      <input
        ref={inputRef}
        className="min-w-0 flex-1 border-primary border-b bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        placeholder="Module name…"
        readOnly={isAdding}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => {
          if (!name.trim()) cancel();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void commit();
          if (e.key === 'Escape') cancel();
        }}
      />
      <button
        className="shrink-0 rounded-lg border border-border bg-primary px-3 py-1 font-bold text-primary-foreground text-xs disabled:opacity-40"
        disabled={!trimmedName || isAdding}
        onClick={() => void commit()}
        type="button"
      >
        Add
      </button>
      <button
        className="shrink-0 text-muted-foreground hover:text-foreground"
        onClick={cancel}
        type="button"
      >
        Cancel
      </button>
    </div>
  );
}
