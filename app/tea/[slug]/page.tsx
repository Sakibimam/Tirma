import React from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getCatalog } from '@/lib/catalog';
import { TeaDetail } from '@/components/TeaDetail';

interface Props {
  params: Promise<{ slug: string }>;
}

export const revalidate = 60;

export async function generateStaticParams() {
  return (await getCatalog()).map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const tea = (await getCatalog()).find((p) => p.slug === slug);
  if (!tea) return { title: 'Not found' };

  return {
    title: tea.title,
    description: [tea.pitch, tea.origin, tea.harvest, `₹${tea.price}${tea.baseWeight ? ` for ${tea.baseWeight}` : ''}.`].filter(Boolean).join(' '),
    openGraph: {
      title: `${tea.title} — TIRMA`,
      description: tea.pitch,
      ...(tea.photo ? { images: [{ url: tea.photo }] } : {}),
    },
  };
}

export default async function TeaPage({ params }: Props) {
  const { slug } = await params;
  const products = await getCatalog();
  const tea = products.find((p) => p.slug === slug);
  if (!tea) notFound();

  const related = products.filter((p) => p.id !== tea.id).slice(0, 3);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: tea.title,
    description: tea.description,
    ...(tea.photo ? { image: tea.photo } : {}),
    brand: { '@type': 'Brand', name: 'TIRMA' },
    offers: {
      '@type': 'Offer',
      priceCurrency: 'INR',
      price: tea.price,
      availability: tea.inStock
        ? 'https://schema.org/InStock'
        : 'https://schema.org/OutOfStock',
    },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
      />
      <TeaDetail tea={tea} related={related} />
    </>
  );
}
