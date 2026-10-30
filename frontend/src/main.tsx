import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { IconContext } from "@phosphor-icons/react";
import { LazyMotion, MotionConfig } from "motion/react";
import * as Tooltip from "@radix-ui/react-tooltip";
import { ToastProvider } from "./ui";
import App from "./App";
import { PwaProvider } from "./pwa";
import "./styles.css";
import "./discovery.css";
import "./excerpts.css";
import "highlight.js/styles/github.css";
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 15000, refetchOnWindowFocus: true },
  },
});
const features = () =>
  import("./motion-features").then((module) => module.default);
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <LazyMotion features={features} strict>
          <MotionConfig
            reducedMotion="user"
            transition={{ type: "spring", stiffness: 420, damping: 36 }}
          >
            <Tooltip.Provider delayDuration={450}>
              <IconContext.Provider value={{ weight: "regular", size: 20 }}>
                <ToastProvider>
                  <PwaProvider>
                    <App />
                  </PwaProvider>
                </ToastProvider>
              </IconContext.Provider>
            </Tooltip.Provider>
          </MotionConfig>
        </LazyMotion>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
