'use client'

/**
 * A filter chip that answers the press.
 *
 * The list takes a moment to arrive from the server. Until it does the chip already shows
 * what it was pressed to, and `data-loading` lets the list dim itself: without either, a
 * press that worked looks like one that did not.
 */

import Link, { useLinkStatus } from 'next/link'

function Face({ active, children }: { active: boolean; children: React.ReactNode }) {
  const { pending } = useLinkStatus()
  const on = pending ? !active : active
  return (
    <span
      data-loading={pending ? '' : undefined}
      className={`inline-block rounded-full border px-3 py-1 text-sm ${
        on
          ? 'border-fwm-navy bg-fwm-navy/10 font-medium text-fwm-navy'
          : 'border-neutral-300 text-neutral-600 hover:border-neutral-400 dark:border-neutral-700 dark:text-neutral-400'
      }`}
    >
      {children}
    </span>
  )
}

export function Chip({
  href,
  active,
  clears = true,
  children,
}: {
  href: string
  active: boolean
  /** Pressing it while on turns it off. "Everyone" is the one that does not. */
  clears?: boolean
  children: React.ReactNode
}) {
  return (
    // Not prefetched: a dozen versions of a page that reads every member.
    // Keeps its place, so the press is not answered by a jump to the top.
    <Link
      href={href}
      prefetch={false}
      scroll={false}
      title={active && clears ? 'Clear this filter' : undefined}
      aria-current={active ? 'true' : undefined}
    >
      <Face active={active}>{children}</Face>
    </Link>
  )
}
