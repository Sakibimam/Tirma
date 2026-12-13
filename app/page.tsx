import React from 'react';
import { getApprovedReviews, getCatalog } from '@/lib/catalog';
import {
  Hero,
  ShopRange,
  Gardens,
  Standards,
  StarterBox,
  Reviews,
  JournalTeaser,
} from '@/components';

export const revalidate = 60;

export default async function Home() {
  const [products, reviews] = await Promise.all([getCatalog(), getApprovedReviews()]);
  return (
    <>
      <Hero />
      {/* Shop sits directly under the hero: someone who wants tea should not
          have to scroll past a manifesto to buy any. */}
      <ShopRange products={products} />
      <Gardens />
      <Standards />
      <StarterBox box={products.find((p) => p.slug === 'the-index-box')} />
      <Reviews reviews={reviews} />
      <JournalTeaser />
    </>
  );
}
