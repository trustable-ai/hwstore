import * as React from "react";

import { cn } from "@/lib/utils";

const Avatar = ({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) => (
  <span
    className={cn(
      "flex h-9 w-9 shrink-0 select-none items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary",
      className,
    )}
    {...props}
  />
);

export { Avatar };