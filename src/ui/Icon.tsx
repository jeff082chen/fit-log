const paths = {
  today: 'M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z',
  progress: 'M3 19h18M5 15l5-6 4 3 6-8m-5 0h5v5',
  body: 'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zM7 8q5-4 10 0M12 12l2-4',
  food: 'M4 3v5q0 3 3 3t3-3V3M7 3v18M19 21V3q-5 2-5 10h5',
  settings:
    'M4 6h5m4 0h7M4 12h10m4 0h2M4 18h2m4 0h10M9 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0M14 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  lift: 'M2 10v4m3-7v10M8 5v14m0-7h8m0-7v14m3-12v10m3-7v4',
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  tick: 'M5 12l4 4L19 6',
  health: 'M2 13h5l2.5-6L13 17l2.5-7 1.5 3h5M4 9C2 2 9 1 12 5 15 1 22 2 20 9M6 16l6 5 6-5',
  pulse: 'M2 12h5l3-8 4 16 3-8h5',
  right: 'M9 5l7 7-7 7',
}
export default function Icon({ name, size = 21 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  )
}
