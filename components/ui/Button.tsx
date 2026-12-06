import React from 'react';
import { cn } from '@/lib/utils';
import { Loader2 } from 'lucide-react';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'copper';
  size?: 'sm' | 'md' | 'lg' | 'icon';
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = 'secondary',
      size = 'md',
      loading = false,
      disabled,
      children,
      ...props
    },
    ref
  ) => {
    const baseStyles =
      'inline-flex items-center justify-center font-sans font-medium transition-all duration-150 select-none rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest/50 focus-visible:ring-offset-1 focus-visible:ring-offset-surface active:translate-y-[0.5px] disabled:opacity-55 disabled:pointer-events-none';

    const variantStyles = {
      primary:
        'bg-charcoal text-white hover:bg-[#222D26] border border-charcoal shadow-[0_1px_1px_rgba(20,23,21,0.08)] dark:bg-[#2D6246] dark:border-[#377554] dark:text-white dark:hover:bg-[#347151]',
      secondary:
        'bg-surface text-text-primary border border-border hover:bg-surface-subtle hover:border-border-strong shadow-[0_1px_1px_rgba(20,23,21,0.03)] dark:bg-[#19211C] dark:text-[#EFF2EE] dark:border-[#2C3730] dark:hover:bg-[#202B24] dark:hover:border-[#3B4A40]',
      outline:
        'bg-transparent text-text-secondary border border-border hover:text-text-primary hover:bg-surface-subtle hover:border-border-strong dark:text-[#C1C9C3] dark:border-[#2B362F] dark:hover:text-white dark:hover:bg-[#18201B]',
      ghost:
        'bg-transparent text-text-secondary hover:bg-surface-muted/80 hover:text-text-primary dark:text-[#A4AEA6] dark:hover:bg-[#1B241E] dark:hover:text-white',
      copper:
        'bg-copper text-white hover:bg-copper-hover border border-copper shadow-[0_1px_1px_rgba(20,23,21,0.08)]',
    };

    const sizeStyles = {
      sm: 'h-8 px-3 text-xs',
      md: 'h-9 px-3.5 text-xs',
      lg: 'h-10 px-4 text-[13px]',
      icon: 'h-8 w-8 p-0',
    };

    return (
      <button
        ref={ref}
        className={cn(baseStyles, variantStyles[variant], sizeStyles[size], className)}
        disabled={disabled || loading}
        {...props}
      >
        {loading && <Loader2 className="w-3.5 h-3.5 mr-2 animate-spin" />}
        {children}
      </button>
    );
  }
);

Button.displayName = 'Button';
