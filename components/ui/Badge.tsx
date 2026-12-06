import React from 'react';
import { cn } from '@/lib/utils';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: 'default' | 'forest' | 'copper' | 'neutral' | 'outline' | 'success';
  size?: 'xs' | 'sm' | 'md';
}

export function Badge({
  className,
  variant = 'default',
  size = 'sm',
  children,
  ...props
}: BadgeProps) {
  const variantStyles = {
    default: 'bg-surface-subtle text-text-primary border-border dark:bg-[#1B221D] dark:text-[#EFF2EE] dark:border-[#2B352E]',
    forest: 'bg-[#EEF5F1] text-[#2F5741] border-[#C9DED2] dark:bg-[#182920] dark:text-[#86BA9B] dark:border-[#2B4637]',
    copper: 'bg-[#FAF1EC] text-[#8E4C2C] border-[#E7C9BA] dark:bg-[#241A15] dark:text-[#E29A75] dark:border-[#4C3427]',
    neutral: 'bg-surface-subtle text-text-secondary border-border dark:bg-[#19201B] dark:text-[#B9C2BC] dark:border-[#2A332D]',
    outline: 'bg-transparent text-text-muted border-border dark:text-[#8E9891] dark:border-[#2A332D]',
    success: 'bg-[#ECF5EF] text-[#25603E] border-[#C1DEC9] dark:bg-[#16271D] dark:text-[#7FD19C] dark:border-[#284735]',
  };

  const sizeStyles = {
    xs: 'text-[11px] px-1.5 py-0.5 leading-tight font-sans',
    sm: 'text-[11px] px-2 py-0.5 leading-tight font-sans',
    md: 'text-xs px-2.5 py-1 leading-tight font-sans',
  };

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 font-medium rounded-md border max-w-full break-words tabular-nums',
        variantStyles[variant],
        sizeStyles[size],
        className
      )}
      {...props}
    >
      {children}
    </span>
  );
}
