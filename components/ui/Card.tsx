import React from 'react';
import { cn } from '@/lib/utils';

export function Card({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'w-full min-w-0 max-w-full bg-surface border border-border rounded-lg shadow-[0_1px_2px_rgba(20,23,21,0.03)] dark:bg-[#131815] dark:border-[#242D27] dark:shadow-[0_1px_2px_rgba(0,0,0,0.22)]',
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'px-4 py-3 sm:px-5 sm:py-3.5 border-b border-border-subtle dark:border-[#202823] flex items-center justify-between gap-2 min-w-0',
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function CardTitle({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h3
      className={cn(
        'text-[13px] font-semibold tracking-tight text-text-primary dark:text-[#EFF2EE] min-w-0 break-words',
        className
      )}
      {...props}
    >
      {children}
    </h3>
  );
}

export function CardContent({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('p-4 sm:p-5 min-w-0', className)} {...props}>
      {children}
    </div>
  );
}

