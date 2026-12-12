'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { Search, X, ArrowRight } from 'lucide-react';
import { productsData } from '@/lib/teaData';
import { Product } from '@/types';

interface SearchModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const SearchModal: React.FC<SearchModalProps> = ({ isOpen, onClose }) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Product[]>([]);

  useEffect(() => {
    if (!query.trim()) {
      setResults([]);
      return;
    }

    const q = query.toLowerCase();
    const filtered = productsData.filter((product) => {
      return (
        product.title.toLowerCase().includes(q) ||
        product.subtitle.toLowerCase().includes(q) ||
        product.category.toLowerCase().includes(q) ||
        product.origin.toLowerCase().includes(q) ||
        product.flavorNotes.some((n) => n.toLowerCase().includes(q))
      );
    });
    setResults(filtered);
  }, [query]);

  // Handle ESC key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    if (isOpen) {
      window.addEventListener('keydown', handleKeyDown);
      document.body.style.overflow = 'hidden';
    }
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = 'auto';
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-16 px-4 bg-bark/60 backdrop-blur-sm transition-opacity">
      <div className="w-full max-w-2xl rounded-card border border-[color:var(--line)] bg-cream shadow-lift-lg overflow-hidden">
        {/* Search header */}
        <div className="relative flex items-center border-b border-[color:var(--line)] px-5 py-4 bg-cream-100">
          <Search className="h-4 w-4 text-bark-50 shrink-0" />
          <input
            type="text"
            placeholder="Search whole leaf, CTC, Darjeeling, Kadak, green..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
            className="w-full bg-transparent px-3.5 py-1 text-sm text-bark placeholder:text-bark-50 focus:outline-none"
          />
          <button
            onClick={onClose}
            className="p-1 text-bark-50 hover:text-bark transition-colors"
            aria-label="Close search"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Quick Suggestion Tags */}
        <div className="bg-cream px-5 py-3 border-b border-[color:var(--line)] flex flex-wrap items-center gap-2 text-xs">
          <span className="text-bark-50">Explore:</span>
          {['Darjeeling', 'Kadak', 'Assam', 'Green tea', 'Dhaba chai'].map((tag) => (
            <button
              key={tag}
              onClick={() => setQuery(tag)}
              className="rounded-full border border-[color:var(--line)] bg-cream-100 px-3 py-1 text-xs text-bark-70 hover:border-garden-500 hover:text-bark transition-colors"
            >
              {tag}
            </button>
          ))}
        </div>

        {/* Search Results */}
        <div className="max-h-[60vh] overflow-y-auto p-5">
          {query.trim() === '' ? (
            <div className="text-center py-8">
              <p className="text-sm text-bark-50">
                Search by tea, region or flavour notes.
              </p>
            </div>
          ) : results.length > 0 ? (
            <div className="divide-y divide-[color:var(--line)]">
              {results.map((product) => (
                <Link
                  key={product.id}
                  href={`/tea/${product.slug}`}
                  onClick={onClose}
                  className="group flex items-center gap-4 py-3 px-3 rounded-soft hover:bg-cream-100 transition-colors"
                >
                  <div className="relative h-14 w-14 overflow-hidden rounded-soft bg-cream-200 shrink-0">
                    {product.photo && (
                      <Image src={product.photo} alt="" fill sizes="64px" className="object-cover" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 text-xs text-bark-50">
                      <span>{product.category}</span>
                      <span>·</span>
                      <span>{product.origin}</span>
                    </div>
                    <h4 className="font-display text-sm font-medium text-bark truncate">
                      {product.title}
                    </h4>
                    <p className="text-xs text-bark-70 truncate">
                      {product.flavorNotes.join(' · ')}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="tabular-nums text-sm font-medium text-bark">
                      ₹{product.price.toLocaleString('en-IN')}
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="text-center py-10">
              <p className="text-bark text-sm">No teas found for &ldquo;{query}&rdquo;</p>
              <p className="text-xs text-bark-50 mt-1">
                Try searching &ldquo;Assam&rdquo;, &ldquo;Darjeeling&rdquo;, or &ldquo;Kadak&rdquo;
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
