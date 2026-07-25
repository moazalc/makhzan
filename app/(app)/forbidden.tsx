import Link from "next/link";
import { ShieldOff } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// Rendered (with a real 403 status) when a Server Component calls `forbidden()`
// — see `guardPage()` in lib/rbac/guard.ts. Requires
// `experimental.authInterrupts` in next.config.ts.
//
// Distinct from error.tsx on purpose: a denial is not a fault, so there is no
// "try again" here. Retrying the same request produces the same 403, and
// offering it invites the user to keep clicking.
export default async function Forbidden() {
  const locale = await getLocale();
  const t = (await getDictionary(locale)).common;

  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <ShieldOff className="size-5" />
      </div>
      <h1 className="text-xl font-semibold">{t.forbidden}</h1>
      <p className="text-sm text-muted-foreground">{t.forbiddenBody}</p>
      <Link href="/" className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
        {t.backToDashboard}
      </Link>
    </div>
  );
}
