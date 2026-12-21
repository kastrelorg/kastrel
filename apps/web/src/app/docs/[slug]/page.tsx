import type { Metadata } from 'next'
import { DocView } from '../../../components/docs/DocView.tsx'
import { PAGES } from '../../../docs/index.ts'

type Props = { params: Promise<{ slug: string }> }

export const dynamicParams = false
export const generateStaticParams = () => PAGES.filter(p => p.slug).map(p => ({ slug: p.slug }))

const pageOf = async ({ params }: Props) => {
  const { slug } = await params
  return PAGES.find(p => p.slug === slug)!
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const p = await pageOf(props)
  return { title: `${p.title}, docs`, description: p.lead }
}

export default async function Doc(props: Props) {
  return <DocView page={await pageOf(props)} />
}
