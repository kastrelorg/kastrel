import type { ReactNode } from 'react'
import { Boot } from '../../components/Boot.tsx'
import { Intro } from '../../components/Intro.tsx'
import { ShareDialog } from '../../components/ShareDialog.tsx'
import { Topbar } from '../../components/Topbar.tsx'
import '../../styles/intro.css'

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className="shell">
      <Intro />
      <Topbar />
      {children}
      <Boot />
      <ShareDialog />
    </div>
  )
}
