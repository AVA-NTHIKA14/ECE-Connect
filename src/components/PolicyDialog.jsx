import React from 'react';
import { X } from 'lucide-react';

export default function PolicyDialog({ title, intro = [], sections = [], closing, onClose }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-navy-950/40"
      role="dialog"
      aria-modal="true"
      aria-labelledby="policy-dialog-title"
    >
      <div className="relative w-full max-w-xl max-h-[85vh] flex flex-col bg-white rounded-xl border border-slate-200 shadow-md text-left">
        <div className="flex items-center justify-between gap-3 p-5 border-b border-slate-200">
          <h2 id="policy-dialog-title" className="text-lg font-semibold text-navy-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:outline-none"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto space-y-3 text-sm text-slate-700 leading-relaxed">
          {intro.map((p) => (
            <p key={p}>{p}</p>
          ))}
          {sections.map((section) => (
            <div key={section.title} className="space-y-1.5">
              <h3 className="font-semibold text-navy-900">{section.title}</h3>
              {section.text && <p>{section.text}</p>}
              {section.items && (
                <ul className="list-disc pl-5 space-y-1">
                  {section.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              )}
            </div>
          ))}
          {closing && <p className="font-medium text-navy-900">{closing}</p>}
        </div>
      </div>
    </div>
  );
}
