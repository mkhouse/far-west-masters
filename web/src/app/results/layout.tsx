/**
 * The public results pages: no sign-in, no officer working, read through the
 * `anon` role (lib/supabase/public.ts). Racers open these on phones at the
 * venue, so everything here is phone-first.
 */

import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = {
  title: { default: 'Far West Masters results', template: '%s · Far West Masters' },
  description: 'Race results and season standings for Far West Masters ski racing.',
  // Until the results move to the club's own domain. Remove this line then.
  robots: { index: false, follow: false },
  icons: { icon: '/icons/results.png', apple: '/icons/results.png' },
}

export default function ResultsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6 sm:py-10">
      <p className="text-sm font-medium">
        <Link href="/results" className="text-fwm-navy">
          Far West Masters results
        </Link>
      </p>
      <main className="mt-4">{children}</main>
    </div>
  )
}
