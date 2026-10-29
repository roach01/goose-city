import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useReducedMotion } from "motion/react";
import * as echarts from "echarts/core";
import { BarChart, LineChart, PieChart } from "echarts/charts";
import {
  AriaComponent,
  GridComponent,
  TooltipComponent,
} from "echarts/components";
import { SVGRenderer } from "echarts/renderers";
import type { EChartsOption } from "echarts";
import cloud from "d3-cloud";
import {
  ArrowRight,
  ArrowClockwise,
  ChartLineUp,
  Hash,
} from "@phosphor-icons/react";
import dayjs from "dayjs";
import { api } from "./api";
import { Button, ErrorState, Select } from "./ui";
import { kindNames, platformName } from "./types";
import { startDate, endDate } from "./utils";

echarts.use([
  BarChart,
  LineChart,
  PieChart,
  AriaComponent,
  GridComponent,
  TooltipComponent,
  SVGRenderer,
]);

interface Count {
  name: string;
  count: number;
}
interface Analytics {
  summary: {
    total: number;
    unread: number;
    favorites: number;
    tag_count: number;
  };
  tags: Count[];
  sources: Count[];
  kinds: Count[];
  trend: { date: string; count: number }[];
  granularity: "day" | "month";
  generated_at: string;
  range: { from: string | null; to: string; days: number };
}
type ChartEvent = { name: string; dataIndex: number };

function Chart({
  option,
  label,
  onClick,
}: {
  option: EChartsOption;
  label: string;
  onClick: (event: ChartEvent) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const click = useRef(onClick);
  click.current = onClick;
  useEffect(() => {
    if (!root.current) return;
    const instance = echarts.init(root.current, undefined, { renderer: "svg" });
    chart.current = instance;
    instance.on("click", (event) =>
      click.current({ name: String(event.name), dataIndex: event.dataIndex }),
    );
    const resize = new ResizeObserver(() => instance.resize());
    resize.observe(root.current);
    return () => {
      resize.disconnect();
      instance.dispose();
      chart.current = null;
    };
  }, []);
  useEffect(() => {
    chart.current?.setOption(option, true);
  }, [option]);
  return (
    <div className="insight-chart" ref={root} role="img" aria-label={label} />
  );
}

interface CloudWord {
  text: string;
  count: number;
  size: number;
  x?: number;
  y?: number;
  rotate?: number;
}
function TagCloud({ tags, scope }: { tags: Count[]; scope: string }) {
  const root = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 600, height: 330 });
  const [words, setWords] = useState<CloudWord[]>([]);
  useEffect(() => {
    if (!root.current) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({
        width: Math.max(240, Math.floor(entry.contentRect.width)),
        height: Math.floor(entry.contentRect.height) || 330,
      });
    });
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!tags.length) {
      setWords([]);
      return;
    }
    const maximum = Math.max(...tags.map((tag) => tag.count));
    const minimum = Math.min(...tags.map((tag) => tag.count));
    const input = tags.map((tag) => ({
      text: tag.name,
      count: tag.count,
      size:
        maximum === minimum
          ? 25
          : 14 +
            (36 * (Math.sqrt(tag.count) - Math.sqrt(minimum))) /
              (Math.sqrt(maximum) - Math.sqrt(minimum)),
    }));
    const layout = cloud<CloudWord>()
      .size([size.width, size.height])
      .words(input)
      .padding(7)
      .rotate(0)
      .font('system-ui, "PingFang SC", sans-serif')
      .fontWeight(550)
      .fontSize((word) =>
        Math.min(
          word.size,
          (size.width - 24) / Math.max(1, [...word.text].length),
        ),
      )
      .timeInterval(15)
      .on("end", (result) => setWords(result));
    layout.start();
    return () => {
      layout.stop();
    };
  }, [tags, size]);
  return (
    <div className="tag-cloud" ref={root}>
      <svg
        viewBox={`${-size.width / 2} ${-size.height / 2} ${size.width} ${size.height}`}
        role="group"
        aria-label="标签词云，字越大，关联资料越多"
      >
        {words.map((word, index) => {
          const params = new URLSearchParams(scope);
          params.set("tags", word.text);
          return (
            <Link
              key={word.text}
              to={`/tags?${params}`}
              className={`cloud-word word-color-${index % 5}`}
              aria-label={`标签 ${word.text}，${word.count} 份资料`}
            >
              <title>
                {word.text} · {word.count} 份资料
              </title>
              <text
                x={word.x}
                y={word.y}
                textAnchor="middle"
                fontSize={word.size}
                fontFamily={'system-ui, "PingFang SC", sans-serif'}
                fontWeight={550}
              >
                {word.text}
              </text>
            </Link>
          );
        })}
      </svg>
    </div>
  );
}

export default function Insights({ onAdd }: { onAdd: () => void }) {
  const [params, setParams] = useSearchParams();
  const requested = Number(params.get("days") || 30);
  const days = [0, 30, 90, 365].includes(requested) ? requested : 30;
  const [dark, setDark] = useState(
    document.documentElement.dataset.theme === "dark",
  );
  const reduceMotion = useReducedMotion();
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: ["analytics", days],
    queryFn: ({ signal }) =>
      api<Analytics>(`/analytics?days=${days}`, { signal }),
    refetchInterval: 60000,
  });
  const data = query.data;
  useEffect(() => {
    document.title = "数据概览 · 鹅城";
    const observer = new MutationObserver(() =>
      setDark(document.documentElement.dataset.theme === "dark"),
    );
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => {
      observer.disconnect();
      document.title = "鹅城";
    };
  }, []);
  const scope = useMemo(() => {
    const next = new URLSearchParams();
    if (data?.range.from) next.set("date_from", data.range.from);
    if (data?.range.to) next.set("date_to", data.range.to);
    return next.toString();
  }, [data?.range.from, data?.range.to]);
  const go = (field?: string, value?: string) => {
    const next = new URLSearchParams(scope);
    if (field && value) next.set(field, value);
    navigate(`/?${next}`);
  };
  const goTrend = (date: string) => {
    if (!data) return;
    let from = startDate(date);
    let to =
      data.granularity === "month"
        ? startDate(dayjs(date).add(1, "month").format("YYYY-MM-DD"))
        : endDate(date);
    if (data.range.from && Date.parse(from) < Date.parse(data.range.from))
      from = data.range.from;
    if (Date.parse(to) > Date.parse(data.range.to)) to = data.range.to;
    navigate(`/?${new URLSearchParams({ date_from: from, date_to: to })}`);
  };
  const options = useMemo(() => {
    if (!data) return null;
    const ink = dark ? "#b8c6bc" : "#6b7b70";
    const grid = dark ? "#303d34" : "#edf0ea";
    const green = dark ? "#a7c9ae" : "#315b4c";
    const colors = dark
      ? ["#a7c9ae", "#7ea88b", "#667f71", "#c4c4a4", "#8c9ca4", "#b0a092"]
      : ["#315b4c", "#71937a", "#a6b8a0", "#c5c8ad", "#8c9f9c", "#c0ab91"];
    const common: EChartsOption = {
      animation: !reduceMotion,
      animationDuration: 400,
      textStyle: { fontFamily: 'system-ui, "PingFang SC", sans-serif' },
      aria: { enabled: true },
      tooltip: {
        renderMode: "richText",
        confine: true,
        backgroundColor: dark ? "#1d2821" : "#fff",
        textStyle: { color: ink, fontSize: 12 },
        borderColor: grid,
      },
    };
    const trend: EChartsOption = {
      ...common,
      grid: { left: 38, right: 16, top: 16, bottom: 28 },
      xAxis: {
        type: "category",
        data: data.trend.map((point) => point.date),
        boundaryGap: false,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: ink,
          fontSize: 10,
          hideOverlap: true,
          formatter: (value: string) =>
            data.granularity === "month"
              ? value.slice(0, 7)
              : value.slice(5).replace("-", "/"),
        },
      },
      yAxis: {
        type: "value",
        minInterval: 1,
        axisLabel: { color: ink, fontSize: 10 },
        splitLine: { lineStyle: { color: grid, type: "dashed" } },
      },
      tooltip: { ...common.tooltip, trigger: "axis" },
      series: [
        {
          type: "line",
          name: "新增资料",
          data: data.trend.map((point) => point.count),
          smooth: 0.2,
          symbol: "circle",
          symbolSize: 7,
          showSymbol: data.trend.length < 16,
          itemStyle: { color: green },
          lineStyle: { width: 2.5 },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: dark ? "#315b4c88" : "#71937a44" },
              { offset: 1, color: "#71937a00" },
            ]),
          },
        },
      ],
    };
    const source: EChartsOption = {
      ...common,
      grid: { left: 88, right: 38, top: 8, bottom: 8 },
      xAxis: { type: "value", show: false },
      yAxis: {
        type: "category",
        inverse: true,
        data: data.sources.map((source) => platformName(source.name)),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: ink,
          fontSize: 11,
          width: 78,
          overflow: "truncate",
        },
      },
      series: [
        {
          type: "bar",
          name: "资料",
          data: data.sources.map((source) => source.count),
          barMaxWidth: 15,
          itemStyle: { color: green, borderRadius: [0, 4, 4, 0] },
          label: { show: true, position: "right", color: ink, fontSize: 11 },
        },
      ],
    };
    const kind: EChartsOption = {
      ...common,
      color: colors,
      series: [
        {
          type: "pie",
          radius: ["56%", "78%"],
          center: ["50%", "50%"],
          label: { show: false },
          itemStyle: {
            borderColor: dark ? "#18211c" : "#fff",
            borderWidth: 3,
            borderRadius: 5,
          },
          data: data.kinds.map((kind) => ({
            name: kindNames[kind.name as keyof typeof kindNames] || kind.name,
            value: kind.count,
          })),
        },
      ],
    };
    return { trend, source, kind, colors };
  }, [data, dark, reduceMotion]);
  return (
    <div className="insights page-enter">
      <header className="insights-header">
        <h1>数据概览</h1>
        <div>
          <Select
            label="统计范围"
            value={String(days)}
            onValueChange={(value) => setParams({ days: value })}
            options={[
              { value: "30", label: "近 30 天" },
              { value: "90", label: "近 90 天" },
              { value: "365", label: "近一年" },
              { value: "0", label: "全部时间" },
            ]}
          />
          <button
            className="icon-button"
            aria-label="刷新统计"
            title="刷新"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            <ArrowClockwise size={18} />
          </button>
        </div>
      </header>
      {query.isPending ? (
        <div className="insight-skeleton">
          <div />
          <div />
          <div />
        </div>
      ) : query.error || !data || !options ? (
        <ErrorState
          message={query.error?.message || "统计暂时不可用"}
          retry={() => void query.refetch()}
        />
      ) : (
        <>
          <section className="insight-totals" aria-label="资料统计">
            {[
              { name: "资料", value: data.summary.total, action: () => go() },
              {
                name: "未读",
                value: data.summary.unread,
                action: () => go("read", "false"),
              },
              {
                name: "收藏",
                value: data.summary.favorites,
                action: () => go("favorite", "true"),
              },
              {
                name: "标签",
                value: data.summary.tag_count,
                action: () => navigate(`/tags?${scope}`),
              },
            ].map((metric) => (
              <button key={metric.name} onClick={metric.action}>
                <span>{metric.name}</span>
                <strong>{metric.value.toLocaleString()}</strong>
                <ArrowRight size={17} />
              </button>
            ))}
          </section>
          {!data.summary.total ? (
            <div className="insight-empty">
              <ChartLineUp size={42} weight="duotone" />
              <h2>这个时间段还没有资料</h2>
              <Button tone="primary" onClick={onAdd}>
                添加资料
              </Button>
              <Link to="/insights?days=0">查看全部时间</Link>
            </div>
          ) : (
            <div className="insights-grid">
              <section className="insight-panel cloud-panel">
                <header>
                  <h2>标签词云</h2>
                  <Link to={`/tags?${scope}`}>
                    浏览标签 <ArrowRight size={15} />
                  </Link>
                </header>
                {data.tags.length ? (
                  <TagCloud tags={data.tags} scope={scope} />
                ) : (
                  <div className="chart-empty">
                    <Hash size={28} />
                    <span>还没有标签</span>
                  </div>
                )}
                <div className="cloud-quick-links">
                  {data.tags.slice(0, 8).map((tag) => (
                    <Link
                      key={tag.name}
                      to={`/tags?${scope}&tags=${encodeURIComponent(tag.name)}`}
                    >
                      <span>#{tag.name.replace(/^#/, "")}</span>
                      <small>{tag.count}</small>
                    </Link>
                  ))}
                </div>
              </section>
              <section className="insight-panel source-panel">
                <header>
                  <h2>来源分布</h2>
                </header>
                <Chart
                  option={options.source}
                  label="各来源资料数量，点击柱形查看资料"
                  onClick={(event) => {
                    const source = data.sources[event.dataIndex];
                    if (source) go("platform", source.name);
                  }}
                />
                <details className="chart-details">
                  <summary>查看明细</summary>
                  <div>
                    {data.sources.map((source) => (
                      <button
                        key={source.name}
                        onClick={() => go("platform", source.name)}
                      >
                        <span>{platformName(source.name)}</span>
                        <strong>{source.count}</strong>
                      </button>
                    ))}
                  </div>
                </details>
              </section>
              <section className="insight-panel trend-panel">
                <header>
                  <h2>收集趋势</h2>
                  <span>{data.granularity === "day" ? "按天" : "按月"}</span>
                </header>
                <Chart
                  option={options.trend}
                  label="新增资料随时间变化，点击日期查看资料"
                  onClick={(event) => {
                    const point = data.trend[event.dataIndex];
                    if (point) goTrend(point.date);
                  }}
                />
                <details className="chart-details">
                  <summary>查看明细</summary>
                  <div>
                    {data.trend
                      .filter((point) => point.count)
                      .map((point) => (
                        <button
                          key={point.date}
                          onClick={() => goTrend(point.date)}
                        >
                          <span>{point.date}</span>
                          <strong>{point.count}</strong>
                        </button>
                      ))}
                  </div>
                </details>
              </section>
              <section className="insight-panel kind-panel">
                <header>
                  <h2>资料类型</h2>
                </header>
                <div className="kind-distribution">
                  <Chart
                    option={options.kind}
                    label="各资料类型占比，点击查看资料"
                    onClick={(event) => {
                      const kind = data.kinds[event.dataIndex];
                      if (kind) go("kind", kind.name);
                    }}
                  />
                  <div className="kind-legend">
                    {data.kinds.map((kind, index) => (
                      <button
                        key={kind.name}
                        onClick={() => go("kind", kind.name)}
                      >
                        <i
                          style={{
                            background:
                              options.colors[index % options.colors.length],
                          }}
                        />
                        <span>
                          {kindNames[kind.name as keyof typeof kindNames] ||
                            kind.name}
                        </span>
                        <strong>{kind.count}</strong>
                      </button>
                    ))}
                  </div>
                </div>
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
