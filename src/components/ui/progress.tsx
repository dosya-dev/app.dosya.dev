"use client"

import { useEffect } from "react"
import { Progress as ProgressPrimitive } from "@base-ui/react/progress"

import { cn } from "@/lib/utils"

type ProgressProps = ProgressPrimitive.Root.Props & {
  /**
   * What is progressing ("Storage", a file name). A bar without a name is
   * read as just "progress bar, 40%". Rendered as the bar's aria-label;
   * pass aria-labelledby or a <ProgressLabel> child instead when the name is
   * already on screen.
   */
  label?: string
  /** Spoken in place of the bare percentage, e.g. "1.2 GB of 5 GB". */
  valueText?: string
}

let warnedUnlabelled = false
function warnUnlabelledOnce() {
  if (warnedUnlabelled) return
  warnedUnlabelled = true
  console.warn("[a11y] <Progress> needs a label (label, aria-label or aria-labelledby).")
}

function Progress({
  className,
  children,
  value,
  label,
  valueText,
  ...props
}: ProgressProps) {
  const unlabelled =
    import.meta.env.DEV && !label && !props["aria-label"] && !props["aria-labelledby"] && !children
  useEffect(() => {
    if (unlabelled) warnUnlabelledOnce()
  }, [unlabelled])
  return (
    <ProgressPrimitive.Root
      value={value}
      data-slot="progress"
      className={cn("flex flex-wrap gap-3", className)}
      aria-label={label}
      getAriaValueText={valueText ? () => valueText : undefined}
      {...props}
    >
      {children}
      <ProgressTrack>
        <ProgressIndicator />
      </ProgressTrack>
    </ProgressPrimitive.Root>
  )
}

function ProgressTrack({ className, ...props }: ProgressPrimitive.Track.Props) {
  return (
    <ProgressPrimitive.Track
      className={cn(
        "relative flex h-1 w-full items-center overflow-x-hidden rounded-full bg-muted",
        className
      )}
      data-slot="progress-track"
      {...props}
    />
  )
}

function ProgressIndicator({
  className,
  ...props
}: ProgressPrimitive.Indicator.Props) {
  return (
    <ProgressPrimitive.Indicator
      data-slot="progress-indicator"
      className={cn("h-full bg-primary transition-all", className)}
      {...props}
    />
  )
}

function ProgressLabel({ className, ...props }: ProgressPrimitive.Label.Props) {
  return (
    <ProgressPrimitive.Label
      className={cn("text-sm font-medium", className)}
      data-slot="progress-label"
      {...props}
    />
  )
}

function ProgressValue({ className, ...props }: ProgressPrimitive.Value.Props) {
  return (
    <ProgressPrimitive.Value
      className={cn(
        "ms-auto text-sm text-muted-foreground tabular-nums",
        className
      )}
      data-slot="progress-value"
      {...props}
    />
  )
}

export {
  Progress,
  ProgressTrack,
  ProgressIndicator,
  ProgressLabel,
  ProgressValue,
}
