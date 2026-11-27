"use client";
import * as React from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { cva, type VariantProps } from "class-variance-authority";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full text-[13px] font-medium transition-all duration-150 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45 cursor-pointer",
  {
    variants: {
      variant: {
        primary: "bg-primary text-primary-fg shadow-[0_6px_18px_rgb(14_15_18/0.18)] hover:brightness-125 dark:shadow-[0_0_0_1px_rgb(196_244_58/0.4),0_8px_26px_rgb(196_244_58/0.22)]",
        accent: "bg-accent text-accent-fg shadow-sm hover:brightness-105",
        secondary: "bg-subtle text-foreground hover:bg-border-strong/60",
        ghost: "hover:bg-subtle",
        danger: "bg-danger text-white hover:opacity-90",
        "danger-ghost": "text-danger hover:bg-danger-soft",
      },
      size: { sm: "h-7 px-3", md: "h-9 px-4", icon: "h-8 w-8" },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);
export function Button({ className, variant, size, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants>) {
  return <button type="button" className={cn(buttonVariants({ variant, size }), className)} {...p} />;
}

const field = "w-full rounded-2xl border border-border-strong bg-surface px-3.5 text-[13px] shadow-[inset_0_1px_0_rgb(0_0_0/0.02)] transition-shadow placeholder:text-muted/70 focus-visible:border-primary focus-visible:outline-3 disabled:opacity-60";
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...p }, ref) {
  return <input ref={ref} className={cn(field, "h-9", className)} {...p} />;
});
export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...p }, ref) {
  return <textarea ref={ref} className={cn(field, "py-2 leading-relaxed resize-y", className)} {...p} />;
});
export function Select({ className, ...p }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cn(field, "h-9 pr-7", className)} {...p} />;
}
export function Label({ className, ...p }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("mb-1 block text-xs font-medium text-foreground", className)} {...p} />;
}

const badgeVariants = cva("inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium leading-none whitespace-nowrap", {
  variants: { tone: { neutral: "bg-subtle text-muted", primary: "bg-primary-soft text-primary", success: "bg-success-soft text-success", warning: "bg-warning-soft text-warning", danger: "bg-danger-soft text-danger", outline: "border border-border-strong text-muted" } },
  defaultVariants: { tone: "neutral" },
});
export function Badge({ className, tone, ...p }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...p} />;
}

export function Switch({ className, ...p }: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root className={cn("h-[18px] w-8 shrink-0 cursor-pointer rounded-full bg-border-strong transition-colors data-[state=checked]:bg-primary", className)} {...p}>
      <SwitchPrimitive.Thumb className="block h-3.5 w-3.5 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[16px]" />
    </SwitchPrimitive.Root>
  );
}

export const Tabs = TabsPrimitive.Root;
export function TabsList({ className, ...p }: React.ComponentProps<typeof TabsPrimitive.List>) {
  return <TabsPrimitive.List className={cn("inline-flex max-w-full gap-0.5 overflow-x-auto rounded-full bg-subtle p-1.5", className)} {...p} />;
}
export function TabsTrigger({ className, ...p }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return <TabsPrimitive.Trigger className={cn("cursor-pointer whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13px] text-muted transition-all hover:text-foreground data-[state=active]:bg-primary data-[state=active]:font-medium data-[state=active]:text-primary-fg data-[state=active]:shadow-sm", className)} {...p} />;
}
export const TabsContent = TabsPrimitive.Content;

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export function DialogContent({ className, children, title, description, ...p }: React.ComponentProps<typeof DialogPrimitive.Content> & { title: string; description?: string }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/30 backdrop-blur-sm" />
      <DialogPrimitive.Content className={cn("glass-card fixed left-1/2 top-[12vh] z-50 w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 rounded-[1.75rem] p-5 shadow-[0_30px_90px_rgb(0_0_0/0.3)]", className)} {...p}>
        <DialogPrimitive.Title className="text-base font-semibold tracking-tight">{title}</DialogPrimitive.Title>
        {description ? <DialogPrimitive.Description className="mt-0.5 text-xs text-muted">{description}</DialogPrimitive.Description> : <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>}
        <div className="mt-3">{children}</div>
        <DialogPrimitive.Close className="absolute right-3 top-3 rounded p-1 text-muted hover:bg-subtle" aria-label="Close"><X className="h-4 w-4" /></DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
export const DialogClose = DialogPrimitive.Close;

/** Label + control with a programmatic association (htmlFor/id). Children must be a single input/select/textarea element. */
export function Field({ label, children, className, hint }: { label: React.ReactNode; children: React.ReactElement<{ id?: string }>; className?: string; hint?: React.ReactNode }) {
  const id = React.useId();
  return <div className={className}><Label htmlFor={id}>{label}</Label>{React.cloneElement(children, { id })}{hint}</div>;
}

export function Skeleton({ className }: { className?: string }) { return <div className={cn("skeleton h-4", className)} aria-hidden />; }

export function EmptyState({ icon, title, children, action }: { icon: React.ReactNode; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-border-strong px-6 py-12 text-center">
      <div className="mb-3 rounded-md bg-subtle p-2 text-muted">{icon}</div>
      <h3 className="text-sm font-medium">{title}</h3>
      {children && <p className="mt-1 max-w-md text-[13px] text-muted">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Card({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("glass-card rounded-3xl", className)} {...p} />;
}

/** Rounded icon chip used in card headers (InsightOS / RevenueX style). */
export function IconChip({ children, className }: { children: React.ReactNode; className?: string }) { return <span className={cn("icon-chip shrink-0", className)} aria-hidden>{children}</span>; }

/** Dark hero card with a lime glow; the headline KPIs of a page live here. */
export function HeroCard({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) { return <div className={cn("hero-card p-6 sm:p-7", className)} {...p} />; }
export function HeroStat({ icon, label, value, unit, sub }: { icon?: React.ReactNode; label: string; value: React.ReactNode; unit?: string; sub?: string }) {
  return (
    <div className="hero-sub p-4 sm:p-5" data-metric>
      <div className="flex items-center gap-2.5 text-[13px] text-white/85">{icon && <span className="grid h-8 w-8 place-items-center rounded-xl bg-white/10" aria-hidden>{icon}</span>}{label}</div>
      <div className="stat mt-3 text-[2.4rem] text-white sm:text-5xl">{value}{unit && <span className="ml-1 text-lg font-normal text-white/50">{unit}</span>}</div>
      {sub && <div className="mt-1 text-xs text-white/55">{sub}</div>}
    </div>
  );
}
/** The signature AI orb. */
export function Orb({ size = 72, className }: { size?: number; className?: string }) { return <div className={cn("orb", className)} style={{ width: size, height: size }} aria-hidden />; }
