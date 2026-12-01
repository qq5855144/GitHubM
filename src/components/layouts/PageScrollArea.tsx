import { forwardRef, type ComponentPropsWithoutRef } from 'react';
import { cn } from '@/lib/utils';

interface PageScrollAreaProps extends ComponentPropsWithoutRef<'div'> {
  viewport?: boolean;
}

const PageScrollArea = forwardRef<HTMLDivElement, PageScrollAreaProps>(
  ({ viewport = false, className, ...props }, ref) => (
    <div
      ref={ref}
      data-route-scroll={viewport ? 'viewport' : 'desktop'}
      className={cn(
        'min-w-0',
        viewport
          ? 'min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain'
          : 'lg:min-h-0 lg:flex-1 lg:overflow-x-hidden lg:overflow-y-auto lg:overscroll-y-contain',
        className,
      )}
      {...props}
    />
  ),
);
PageScrollArea.displayName = 'PageScrollArea';

export default PageScrollArea;
