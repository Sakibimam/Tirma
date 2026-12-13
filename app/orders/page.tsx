import { getCatalog } from '@/lib/catalog';
import OrderHistory from './OrderHistory';

export default async function OrdersPage() {
  return <OrderHistory products={await getCatalog().catch(() => [])} />;
}
