import type { ReactNode } from 'react'
import { Boot } from '../../components/Boot.tsx'
import { Topbar } from '../../components/Topbar.tsx'

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className="shell">
      <Topbar />
      {children}
      <Boot />
    </div>
  )
}
