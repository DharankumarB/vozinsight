import api from './api.js';

export async function downloadDatasetCsv(datasetId) {
  const response = await api.get(`/datasets/${datasetId}/export`, {
    params: { format: 'csv' },
    responseType: 'blob',
    timeout: 60000,
  });
  const disposition = response.headers['content-disposition'] || '';
  const filename = /filename="([^"]+)"/i.exec(disposition)?.[1] || 'vozinsight-dataset.csv';
  const downloadUrl = window.URL.createObjectURL(response.data);

  try {
    const anchor = document.createElement('a');
    anchor.href = downloadUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    window.setTimeout(() => window.URL.revokeObjectURL(downloadUrl), 0);
  }
}
