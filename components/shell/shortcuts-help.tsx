import { Dialog } from "@/components/ui/ui";

const GROUPS: { keys: string; description: string }[] = [
  { keys: "Ctrl/Cmd K", description: "Open the command palette" },
  { keys: "n", description: "New trade" },
  { keys: "g d", description: "Go to dashboard" },
  { keys: "g t", description: "Go to trades" },
  { keys: "g j", description: "Go to daily journal" },
  { keys: "g r", description: "Go to reviews" },
  { keys: "g a", description: "Go to analytics" },
  { keys: "f", description: "Toggle focus mode" },
  { keys: "Esc", description: "Close a dialog, drawer or focus mode" },
  { keys: "?", description: "Show this list" },
];

/** Shortcut reference, opened with `?`. Ignored (by the caller) while typing in a field, so this list is the only place it's spelled out. */
export function ShortcutsHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Keyboard shortcuts" size="sm">
      <dl className="divide-y divide-rule-soft text-sm">
        {GROUPS.map((g) => (
          <div key={g.keys} className="flex items-center justify-between gap-4 py-2">
            <dt className="text-ink-2">{g.description}</dt>
            <dd className="flex gap-1">
              {g.keys.split(" ").map((k, i) => (
                <kbd key={i} className="meta rounded-none border border-rule-soft px-1.5 py-0.5 text-[0.6875rem]">
                  {k}
                </kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
