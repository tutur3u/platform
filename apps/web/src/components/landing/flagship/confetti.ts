const colors = ['pink', 'blue', 'purple', 'orange', 'green', 'red'];

// Deterministic pieces keep the static document the same on every request.
export function confetti(count = 16) {
  const pieces = Array.from({ length: count }, (_, i) => {
    const angle = Math.PI * (1.08 + (0.84 * (i + 0.5)) / count);
    const distance = 96 + ((i * 61) % 88);
    const x = Math.round(distance * Math.cos(angle));
    const y = Math.round(distance * Math.sin(angle)) - 18;
    return `<i style="--x:${x}px;--y:${y}px;--r:${((i * 67) % 620) - 310}deg;--w:${(i * 41) % 120}ms;--c:var(--${colors[i % colors.length]}-ink)"></i>`;
  });
  return `<span class="cf" aria-hidden="true">${pieces.join('')}</span>`;
}

export const check =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 12 5 5L20 6" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/></svg>';
