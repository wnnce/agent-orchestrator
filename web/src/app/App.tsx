import { QueryClientProvider } from "@tanstack/react-query";
import { LazyMotion, MotionConfig } from "motion/react";
import { RouterProvider } from "react-router";
import { ThemeProvider } from "@/lib/theme";
import { createSessionStreams, SessionStreamsProvider } from "@/live/session";
import { createQueryClient } from "@/queries/client";
import { ConfirmHost } from "@/ui/confirm";
import { Toaster } from "@/ui/Toaster";
import { TooltipProvider } from "@/ui/Tooltip";
import { createAppRouter } from "./router";

const queryClient = createQueryClient();
const sessionStreams = createSessionStreams(queryClient);
const router = createAppRouter();
const loadMotionFeatures = () => import("@/lib/motionFeatures").then((m) => m.default);

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <SessionStreamsProvider streams={sessionStreams}>
        <ThemeProvider>
          <MotionConfig reducedMotion="user">
            <LazyMotion features={loadMotionFeatures} strict>
              <TooltipProvider delayDuration={400}>
                <RouterProvider router={router} />
                <ConfirmHost />
                <Toaster />
              </TooltipProvider>
            </LazyMotion>
          </MotionConfig>
        </ThemeProvider>
      </SessionStreamsProvider>
    </QueryClientProvider>
  );
}
