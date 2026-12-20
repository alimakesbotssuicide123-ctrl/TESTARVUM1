import React from 'react';
import { IntegrityStatus, SystemIntegrityItem } from '../types/arvum';

interface SystemIntegrityPanelProps {
  items: SystemIntegrityItem[];
}

function getIntegrityStatusClasses(status: IntegrityStatus): {
  text: string;
  dot: string;
} {
  switch (status) {
    case 'Active':
      return { text: 'text-[#064e3b]', dot: 'bg-[#10b981]' };
    case 'Configured':
      return { text: 'text-[#064e3b]', dot: 'bg-[#064e3b]' };
    case 'Simulated':
      return { text: 'text-blue-800', dot: 'bg-blue-600' };
    case 'Fault':
      return { text: 'text-amber-800', dot: 'bg-amber-500' };
    case 'Not connected':
      return { text: 'text-[#64748b]', dot: 'bg-slate-400' };
    case 'Connected':
      return { text: 'text-[#064e3b]', dot: 'bg-[#10b981]' };
  }
}

export const SystemIntegrityPanel: React.FC<SystemIntegrityPanelProps> = ({ items }) => {
  return (
    <section
      aria-labelledby="system-integrity-heading"
      className="rounded-xl border border-[#e2e8f0] bg-white p-5 sm:p-6 h-full flex flex-col"
    >
      <div className="pb-4 border-b border-[#e2e8f0]">
        <h2
          id="system-integrity-heading"
          className="font-display text-lg font-bold text-[#0f172a]"
        >
          System Data Integrity
        </h2>
        <p className="mt-1 text-xs text-[#64748b]">
          Transparent origin and connectivity status for every component in this prototype.
        </p>
      </div>

      <div className="overflow-x-auto flex-1 flex flex-col justify-center">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[#e2e8f0]">
              <th scope="col" className="py-2.5 pr-4 text-xs font-semibold text-[#64748b]">
                System Component
              </th>
              <th scope="col" className="py-2.5 px-3 text-xs font-semibold text-[#64748b]">
                Status
              </th>
              <th scope="col" className="py-2.5 pl-3 text-xs font-semibold text-[#64748b] hidden sm:table-cell">
                Notes
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#e2e8f0]">
            {items.map((item) => {
              const style = getIntegrityStatusClasses(item.status);
              return (
                <tr key={item.id} className="hover:bg-[#f8fafc] transition-colors">
                  <td className="py-2.5 pr-4 text-sm font-medium text-[#0f172a]">
                    {item.component}
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span className={`inline-flex items-center gap-2 text-xs font-semibold ${style.text}`}>
                      <span
                        className={`inline-block h-2 w-2 rounded-full ${style.dot}`}
                        aria-hidden="true"
                      />
                      <span>{item.status}</span>
                    </span>
                  </td>
                  <td className="py-2.5 pl-3 text-xs text-[#64748b] hidden sm:table-cell">
                    {item.detail}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
};
