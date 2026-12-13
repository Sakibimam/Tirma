import React from 'react';
export const Reviews: React.FC<{ reviews: { id: number; display_name: string; body: string; rating: number }[] }> = ({ reviews }) => reviews.length > 0 && (
  <section className="bg-cream-100 py-20 lg:py-28">
    <div className="mx-auto max-w-shell px-6 sm:px-10 lg:px-16">
      <header className="max-w-2xl">
        <p className="eyebrow">In use</p>
        <h2 className="mt-3 font-display text-d-md">Customer reviews.</h2>
      </header>

      <div className="mt-12 grid gap-6 md:grid-cols-2 lg:grid-cols-4">
        {reviews.map((t) => (
          <figure
            key={t.id}
            className="flex flex-col rounded-card bg-white/70 p-6 border border-[color:var(--line)]"
          >
            <blockquote className="flex-1 text-[0.9375rem] leading-[1.7] text-bark-70">
              &ldquo;{t.body}&rdquo;
            </blockquote>
            <figcaption className="mt-5 border-t border-[color:var(--line)] pt-4">
              <span className="block font-display text-[1.0625rem] text-bark">{t.display_name}</span>
              <span className="mt-0.5 block text-xs text-bark-50">
                {t.rating}/5
              </span>
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  </section>
);
