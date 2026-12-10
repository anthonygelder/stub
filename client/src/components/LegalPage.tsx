import type { ReactNode } from 'react';

export function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <main className="max-w-2xl mx-auto px-4 py-8 text-sm leading-relaxed">
      <h1 className="text-2xl font-bold mb-1">{title}</h1>
      <p className="text-gray-400 mb-6">Last updated: {updated}</p>
      <div className="space-y-4 [&_h2]:font-semibold [&_h2]:text-base [&_h2]:mt-6 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1">
        {children}
      </div>
    </main>
  );
}
