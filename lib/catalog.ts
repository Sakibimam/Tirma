import 'server-only';
import { unstable_cache } from 'next/cache';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { productsData } from '@/lib/teaData';
import type { Product } from '@/types';

const loadCatalog = unstable_cache(async (): Promise<Product[]> => {
  const db = getSupabaseAdmin();
  if (!db) throw new Error('Catalog is not configured.');
  const { data, error } = await db.from('catalog_products')
    .select('id,slug,title,attributes,upcoming,catalog_categories(label),catalog_variants(sku,label,grams,price_paise,compare_at_paise,stock_qty,reserved_qty,sort_order,active)')
    .eq('active', true).order('sort_order').order('id');
  if (error) throw error;
  return data.flatMap((row) => {
    const variants = row.catalog_variants.filter((v) => v.active).sort((a, b) => a.sort_order - b.sort_order);
    const first = variants[0];
    if (!first) return [];
    const category = row.catalog_categories as unknown as { label: string };
    return [{
      ...row.attributes,
      id: row.id, slug: row.slug, title: row.title, category: category.label, isUpcoming: row.upcoming,
      price: first.price_paise / 100,
      ...(row.slug !== 'the-index-box' && first.compare_at_paise !== null ? { originalPrice: first.compare_at_paise / 100 } : {}),
      inStock: !row.upcoming && variants.some((v) => v.stock_qty > v.reserved_qty),
      packageSizes: variants.map((v) => ({
        sku: v.sku, label: v.label, grams: v.grams ?? undefined, price: v.price_paise / 100,
        inStock: !row.upcoming && v.stock_qty > v.reserved_qty,
      })),
    } as Product];
  });
}, ['store-catalog'], { revalidate: 60 });

export async function getCatalog(): Promise<Product[]> {
  try {
    return await loadCatalog();
  } catch (error) {
    if (process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD) return productsData;
    throw error;
  }
}

export const getApprovedReviews = unstable_cache(async () => {
  const db = getSupabaseAdmin();
  if (!db) return [];
  const { data, error } = await db.from('product_reviews').select('id,display_name,body,rating')
    .eq('approved', true).order('created_at', { ascending: false }).limit(12);
  return error ? [] : data;
}, ['store-reviews'], { revalidate: 60 });
