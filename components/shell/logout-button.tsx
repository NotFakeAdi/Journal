import { logoutAction } from "@/lib/auth/actions";
import { Icon } from "./icons";

/**
 * Signs the owner out. `logoutAction` is owned by another agent
 * (lib/auth/actions.ts); if it isn't there yet this file simply won't
 * compile until it lands — see this agent's final report.
 */
export function LogoutButton({ className }: { className?: string }) {
  return (
    <form action={logoutAction}>
      <button type="submit" className={className ?? "label flex w-full items-center gap-2.5 px-3 py-2 text-muted hover:text-ink"}>
        <Icon name="logout" />
        Log out
      </button>
    </form>
  );
}
