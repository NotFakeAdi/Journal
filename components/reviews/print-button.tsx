"use client";

import { Button } from "@/components/ui/ui";

/** Opens the browser's print dialog, where "Save as PDF" produces the PDF. No dependency. */
export function PrintButton() {
  return (
    <Button variant="primary" size="sm" onClick={() => window.print()}>
      Export PDF
    </Button>
  );
}
