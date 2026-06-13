import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
} from 'chart.js';
import { Line } from 'react-chartjs-2';
import styles from './HistoryChart.module.css';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Legend);

/** Format Unix timestamp → HH:MM */
function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts * 1000);
  return d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Line chart showing 3 temperature sensors over time.
 * null values produce gaps in the line (spanGaps: false).
 * @param {{ records: Array }} props
 */
export default function HistoryChart({ records }) {
  if (!records || records.length === 0) {
    return <div className={styles.empty}>Brak danych historycznych</div>;
  }

  const labels = records.map((r) => fmtTime(r.ts));

  const dataset = (label, key, color) => ({
    label,
    data: records.map((r) => (r[key] === null || r[key] === undefined ? null : r[key])),
    borderColor: color,
    backgroundColor: color + '22',
    borderWidth: 2,
    pointRadius: records.length > 120 ? 0 : 2,
    spanGaps: false,
    tension: 0.3,
  });

  const data = {
    labels,
    datasets: [
      dataset('Piec', 'piec', '#f97316'),
      dataset('Zasilanie', 'zasilanie', '#38bdf8'),
      dataset('Powrót', 'powrot', '#a78bfa'),
    ],
  };

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: {
        labels: { color: '#94a3b8', boxWidth: 14 },
      },
      title: {
        display: true,
        text: 'Historia temperatur',
        color: '#e2e8f0',
        font: { size: 14 },
      },
    },
    scales: {
      x: {
        ticks: {
          color: '#64748b',
          maxTicksLimit: 12,
          maxRotation: 0,
        },
        grid: { color: '#1e293b' },
      },
      y: {
        ticks: { color: '#64748b', callback: (v) => `${v}°C` },
        grid: { color: '#334155' },
      },
    },
  };

  return (
    <div className={styles.wrapper}>
      <Line data={data} options={options} />
    </div>
  );
}
