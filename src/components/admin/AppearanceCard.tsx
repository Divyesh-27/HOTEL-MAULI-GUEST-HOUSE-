import { Monitor, Moon, Sun, Palette } from 'lucide-react';
import { useTheme } from 'next-themes';
import { cn } from '@/lib/utils';

const OPTIONS = [
  { value: 'system', label: 'System', icon: Monitor, hint: 'Follow the Windows light/dark setting' },
  { value: 'light', label: 'Light', icon: Sun, hint: 'Always light' },
  { value: 'dark', label: 'Dark', icon: Moon, hint: 'Always dark' },
] as const;

/** Admin Controls → Settings → Appearance. Saved on this computer only. */
const AppearanceCard = () => {
  const { theme, setTheme } = useTheme();
  const current = theme || 'light';

  return (
    <div className="bg-card p-6 rounded-xl border border-border shadow-sm space-y-4">
      <div>
        <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
          <Palette className="w-5 h-5 text-primary" /> Appearance
        </h3>
        <p className="text-sm text-muted-foreground mt-1">
          Choose the app theme. The sun/moon button in the header switches between light and dark.
        </p>
      </div>
      <div className="grid grid-cols-3 gap-3 max-w-xl" role="radiogroup" aria-label="Theme">
        {OPTIONS.map(({ value, label, icon: Icon, hint }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={current === value}
            title={hint}
            onClick={() => setTheme(value)}
            className={cn(
              'flex items-center justify-center gap-2 px-4 py-2.5 rounded-md border text-sm font-semibold transition-all',
              current === value
                ? 'bg-primary text-primary-foreground border-primary shadow-sm'
                : 'bg-secondary text-foreground border-border hover:bg-secondary/80'
            )}
          >
            <Icon className="w-4 h-4" /> {label}
          </button>
        ))}
      </div>
    </div>
  );
};

export default AppearanceCard;
