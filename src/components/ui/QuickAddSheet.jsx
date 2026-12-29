import { Calendar, CheckSquare, ShoppingCart, X, Plus } from 'lucide-react';
import { COLORS } from '../../utils/constants.js';

export function QuickAddSheet({ isOpen, onClose, onAddEvent, onAddTask, onAddShopping }) {
  if (!isOpen) return null;

  const actions = [
    {
      id: 'event',
      label: 'Wydarzenie',
      desc: 'Dodaj do kalendarza rodzinnego',
      icon: Calendar,
      bgColor: 'bg-sky-500/15',
      borderColor: 'border-sky-500/30',
      textColor: 'text-sky-400',
      onClick: () => {
        onClose();
        onAddEvent?.();
      },
    },
    {
      id: 'task',
      label: 'Zadanie',
      desc: 'Nowy obowiązek dla domowników',
      icon: CheckSquare,
      bgColor: 'bg-amber-500/15',
      borderColor: 'border-amber-500/30',
      textColor: 'text-amber-400',
      onClick: () => {
        onClose();
        onAddTask?.();
      },
    },
    {
      id: 'shopping',
      label: 'Zakup',
      desc: 'Dopisz produkt do listy zakupów',
      icon: ShoppingCart,
      bgColor: 'bg-emerald-500/15',
      borderColor: 'border-emerald-500/30',
      textColor: 'text-emerald-400',
      onClick: () => {
        onClose();
        onAddShopping?.();
      },
    },
  ];

  return (
    <>
      <div
        onClick={onClose}
        className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs transition-opacity animate-fadeIn"
      />

      <div className="fixed bottom-0 left-0 right-0 z-50 max-w-lg mx-auto bg-[#1A1A1E] border-t border-stone-800 rounded-t-3xl shadow-2xl p-5 pb-8 animate-slideUp">
        <div
          className="w-12 h-1.5 bg-stone-700/70 rounded-full mx-auto mb-4 cursor-pointer"
          onClick={onClose}
        />

        <div className="flex items-center justify-between pb-3 border-b border-stone-800/80 mb-4">
          <div className="flex items-center gap-2">
            <Plus size={18} className="text-amber-400" />
            <h3 style={{ fontFamily: 'Fraunces', color: COLORS.ink }} className="text-lg font-bold">
              Szybkie dodawanie
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full text-stone-400 hover:text-stone-100 hover:bg-stone-800 transition"
          >
            <X size={18} />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5">
          {actions.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                className="p-3.5 rounded-2xl border border-[#2C2C34] bg-[#141417] hover:border-amber-500/40 text-left flex items-center gap-3.5 transition active:scale-[0.99] cursor-pointer"
              >
                <div
                  className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border ${item.bgColor} ${item.borderColor} ${item.textColor}`}
                >
                  <Icon size={20} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-bold text-stone-100">{item.label}</div>
                  <div className="text-xs text-stone-400 truncate mt-0.5">{item.desc}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}

export default QuickAddSheet;
