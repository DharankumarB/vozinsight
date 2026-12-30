import { useMemo } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { describeChartCoverage, extractChartPoints } from './worksheetMetadata.js';

/**
 * The charts drawn from a worksheet's own cells.
 *
 * recharts is already a VozInsight dependency — the VisualIQ dashboard uses it — so
 * this adds no new dependency and no second charting stack. It imports nothing from
 * the dashboard, so the two stay decoupled: a change to either cannot break the
 * other.
 *
 * The one rule that matters is inherited from the server's chart extraction: **a
 * blank or non-numeric cell is skipped and counted, never plotted as zero.** A chart
 * that drew an empty cell as zero would be inventing a value the user never typed,
 * and the lie would be invisible. `extractChartPoints` is the same reader the server
 * uses, so the preview in the dialog and the chart on the page cannot disagree.
 *
 * Charts are presentation. Nothing here writes a cell, and deleting a chart deletes
 * the definition and touches no value.
 */

const SERIES_COLOURS = ['#7a4cff', '#19c8ee', '#d6bd67', '#7ca8b5', '#e0895a', '#a88dc2', '#6ee7b7', '#f472b6'];

/** recharts needs one flat object per row, so series are keyed by column name. */
function chartData(chart, rows) {
  const { points } = extractChartPoints(chart, rows);
  return points.map((point) => {
    const row = { category: point.category };
    for (const column of chart.valueColumns || []) {
      // A null series value is left null: recharts leaves a gap rather than
      // drawing a zero, which is the same rule applied to a series that is
      // individually blank while another in the same row has a value.
      row[column] = point.values[column] ?? null;
    }
    return row;
  });
}

function ChartBody({ chart, data }) {
  const series = chart.valueColumns || [];
  const margin = { top: 10, right: 14, left: 0, bottom: 34 };

  if (chart.type === 'pie') {
    return (
      <PieChart margin={{ top: 10, right: 10, bottom: 10, left: 10 }}>
        {chart.showLegend !== false ? <Legend /> : null}
        <Tooltip />
        <Pie data={data} dataKey={series[0]} nameKey="category" outerRadius="72%" paddingAngle={2}>
          {data.map((entry, index) => (
            <Cell key={entry.category} fill={SERIES_COLOURS[index % SERIES_COLOURS.length]} />
          ))}
        </Pie>
      </PieChart>
    );
  }

  if (chart.type === 'scatter') {
    // A scatter plots value against value, so the category column supplies X and
    // the first series supplies Y. With two series the second is a separate series
    // of points rather than a second Y axis, which keeps the legend honest.
    return (
      <ScatterChart margin={margin}>
        <CartesianGrid stroke="rgba(255,255,255,0.06)" />
        <XAxis
          type="number"
          dataKey="category"
          name={chart.categoryColumn}
          tick={{ fill: '#9292A3', fontSize: 10 }}
          axisLine={{ stroke: 'rgba(255,255,255,0.12)' }}
          tickLine={false}
        />
        <YAxis tick={{ fill: '#9292A3', fontSize: 10 }} axisLine={{ stroke: 'rgba(255,255,255,0.12)' }} tickLine={false} />
        <Tooltip cursor={{ strokeDasharray: '3 3' }} />
        {chart.showLegend !== false ? <Legend /> : null}
        {series.map((column, index) => (
          <Scatter
            key={column}
            name={column}
            data={data}
            dataKey={column}
            fill={SERIES_COLOURS[index % SERIES_COLOURS.length]}
          />
        ))}
      </ScatterChart>
    );
  }

  const horizontal = chart.type === 'bar';

  if (chart.type === 'line' || chart.type === 'area') {
    return (
      <LineChart data={data} layout={horizontal ? 'vertical' : 'horizontal'} margin={margin}>
        <CartesianGrid stroke="rgba(255,255,255,0.06)" />
        {horizontal ? (
          <YAxis type="category" dataKey="category" tick={{ fill: '#9292A3', fontSize: 10 }} width={70} axisLine={false} tickLine={false} />
        ) : (
          <XAxis dataKey="category" tick={{ fill: '#9292A3', fontSize: 10 }} axisLine={{ stroke: 'rgba(255,255,255,0.12)' }} tickLine={false} interval={0} angle={-20} textAnchor="end" />
        )}
        {horizontal ? (
          <XAxis type="number" tick={{ fill: '#9292A3', fontSize: 10 }} axisLine={false} tickLine={false} />
        ) : (
          <YAxis tick={{ fill: '#9292A3', fontSize: 10 }} axisLine={{ stroke: 'rgba(255,255,255,0.12)' }} tickLine={false} />
        )}
        <Tooltip />
        {chart.showLegend !== false ? <Legend /> : null}
        {series.map((column, index) => (
          chart.type === 'area' ? (
            <Area
              key={column}
              type="monotone"
              dataKey={column}
              name={column}
              stroke={SERIES_COLOURS[index % SERIES_COLOURS.length]}
              fill={SERIES_COLOURS[index % SERIES_COLOURS.length]}
              fillOpacity={0.28}
              strokeWidth={2}
            />
          ) : (
            <Line
              key={column}
              type="monotone"
              dataKey={column}
              name={column}
              stroke={SERIES_COLOURS[index % SERIES_COLOURS.length]}
              strokeWidth={2}
              dot={{ r: 2.5 }}
            />
          )
        ))}
      </LineChart>
    );
  }

  // column and bar
  return (
    <BarChart data={data} layout={horizontal ? 'vertical' : 'horizontal'} margin={margin}>
      <CartesianGrid stroke="rgba(255,255,255,0.06)" />
      {horizontal ? (
        <YAxis type="category" dataKey="category" tick={{ fill: '#9292A3', fontSize: 10 }} width={70} axisLine={false} tickLine={false} />
      ) : (
        <XAxis dataKey="category" tick={{ fill: '#9292A3', fontSize: 10 }} axisLine={{ stroke: 'rgba(255,255,255,0.12)' }} tickLine={false} interval={0} angle={-20} textAnchor="end" />
      )}
      {horizontal ? (
        <XAxis type="number" tick={{ fill: '#9292A3', fontSize: 10 }} axisLine={false} tickLine={false} />
      ) : (
        <YAxis tick={{ fill: '#9292A3', fontSize: 10 }} axisLine={{ stroke: 'rgba(255,255,255,0.12)' }} tickLine={false} />
      )}
      <Tooltip cursor={{ fill: 'rgba(122,76,255,0.10)' }} />
      {chart.showLegend !== false ? <Legend /> : null}
      {series.map((column, index) => (
        <Bar
          key={column}
          dataKey={column}
          name={column}
          fill={SERIES_COLOURS[index % SERIES_COLOURS.length]}
          maxBarSize={54}
          radius={horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]}
        />
      ))}
    </BarChart>
  );
}

export default function WorksheetCharts({ charts = [], rows = [], onEdit }) {
  const drawn = useMemo(
    () => (charts || []).map((chart) => ({ chart, data: chartData(chart, rows) })),
    [charts, rows],
  );

  if (drawn.length === 0) return null;

  return (
    <section className="worksheet-charts" aria-label="Charts">
      {drawn.map(({ chart, data }) => (
        <figure
          key={chart.id}
          className="worksheet-chart"
          data-testid={`worksheet-chart-${chart.id}`}
          style={{ width: Math.min(chart.width || 640, 900), height: chart.height || 360 }}
        >
          <figcaption className="worksheet-chart-caption">
            <span className="worksheet-chart-title">{chart.title || `${chart.type} chart`}</span>
            <span className="worksheet-chart-coverage">{describeChartCoverage(chart, rows)}</span>
            {onEdit ? (
              <button type="button" className="secondary-button" onClick={() => onEdit(chart)}>
                Edit chart
              </button>
            ) : null}
          </figcaption>
          {data.length === 0 ? (
            <p className="worksheet-chart-empty">
              No plottable values in this range. Blank cells are skipped rather than drawn as zero.
            </p>
          ) : (
            <ResponsiveContainer width="100%" height="calc(100% - 42px)">
              <ChartBody chart={chart} data={data} />
            </ResponsiveContainer>
          )}
        </figure>
      ))}
    </section>
  );
}
