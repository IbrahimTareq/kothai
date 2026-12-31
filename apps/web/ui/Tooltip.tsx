import * as RadixTooltip from '@radix-ui/react-tooltip'
import { useState, type ComponentProps, type ReactElement } from 'react'

// Whether a key or the pointer was used last. A menu closed with the mouse hands
// focus back to its trigger, and the trigger's tip came up over nothing and
// stayed. :focus-visible cannot tell: it carries over from whatever had focus
// before, so it read true for a click made while the composer was focused.
let byKeyboard = true
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', () => (byKeyboard = true), true)
  document.addEventListener('pointerdown', () => (byKeyboard = false), true)
}

// A name for something that shows only a glyph. Three were hand-rolled — the
// rail's labels, Expanded's action labels and a smart space's spark — each an
// absolutely positioned span inside its trigger, so one sat under a later row
// and none answered to a keyboard. Radix portals the tip, opens it on hover
// and focus, and closes it on Escape.
//
// It is never the accessible name: the trigger carries its own aria-label, as
// the rail's buttons must on a phone, where they are tabs and no tip shows.
//
// label is a short name. detail adds a sentence under it, for the one tip
// that explains rather than names.
//
// press is for a trigger that does nothing but explain, an ⓘ: a click or a tap
// opens it too, since a finger has no hover and those tips could not be read on a
// phone. A press anywhere else closes it.
//
// Everything else goes to the trigger, so a tip can sit inside a <Menu> or
// <Popover> trigger: they hand it their own handlers, ref and data-state, and
// four menu buttons fell back to the browser's title= for want of it.
export function Tooltip({
  label,
  detail,
  side = 'top',
  press,
  children,
  ...trigger
}: {
  label: string
  detail?: string
  side?: 'top' | 'right' | 'bottom' | 'left'
  press?: boolean
  children: ReactElement
} & Omit<ComponentProps<typeof RadixTooltip.Trigger>, 'children'>) {
  const [open, setOpen] = useState(false)
  // preventDefault is how Radix is told to leave a press alone; it closes on one.
  const pressed = press && {
    onPointerDown: (e: { preventDefault: () => void }) => e.preventDefault(),
    onClick: (e: { preventDefault: () => void }) => {
      e.preventDefault()
      setOpen(true)
    },
  }
  return (
    // No delay: the hand-rolled tips showed on hover at once, and a rail you
    // sweep along should name each stop as you pass it.
    <RadixTooltip.Provider delayDuration={0}>
      <RadixTooltip.Root open={open} onOpenChange={setOpen}>
        <RadixTooltip.Trigger
          asChild
          onFocus={e => {
            if (!byKeyboard) e.preventDefault() // which Radix takes as "leave it closed"
          }}
          {...pressed}
          {...trigger}
        >
          {children}
        </RadixTooltip.Trigger>
        <RadixTooltip.Portal>
          <RadixTooltip.Content
            className={detail ? 'tip tip--detail' : 'tip'}
            side={side}
            sideOffset={8}
            collisionPadding={8}
          >
            {detail ? (
              <>
                <b>{label}</b>
                {detail}
              </>
            ) : (
              label
            )}
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  )
}
