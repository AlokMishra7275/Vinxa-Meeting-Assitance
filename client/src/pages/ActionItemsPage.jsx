import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ListTodo,
  Search,
  Send,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  ArrowUpRight,
  Clock,
  Loader2,
  ExternalLink,
} from 'lucide-react';
import { api } from '../services/api.js';
import { formatMeetingDate } from '../utils/formatters.js';

const PRIORITY_STYLES = {
  high: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  medium: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  low: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
};

const STATUS_STYLES = {
  completed: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  in_progress: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  pending: 'bg-amber-500/15 text-amber-200 border-amber-500/30',
};

export function ActionItemsPage() {
  const [items, setItems] = useState([]);
  const [webhooks, setWebhooks] = useState([]);
  const [selectedHookId, setSelectedHookId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [deadlineFilter, setDeadlineFilter] = useState('all'); // all | specified | unspecified
  const [assigneeFilter, setAssigneeFilter] = useState('');
  const [query, setQuery] = useState('');
  const [dispatchingKey, setDispatchingKey] = useState(null);
  const [editingKey, setEditingKey] = useState(null);
  const [editDraft, setEditDraft] = useState(null);

  const loadData = async () => {
    try {
      const [tasksRes, hooksRes] = await Promise.all([
        api.get('/meetings/action-items'),
        api.get('/webhooks').catch(() => ({ data: { webhooks: [] } })),
      ]);
      setItems(tasksRes.data?.actionItems || []);
      const enabledHooks = (hooksRes.data?.webhooks || []).filter((w) => w.enabled);
      setWebhooks(enabledHooks);
      if (enabledHooks.length > 0 && !selectedHookId) {
        setSelectedHookId(enabledHooks[0].id);
      }
      setError('');
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to load action items.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const assigneeQ = assigneeFilter.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (priorityFilter !== 'all' && (item.priority || 'medium') !== priorityFilter) return false;
      const hasDeadline = item.deadline && item.deadline !== 'Unspecified';
      if (deadlineFilter === 'specified' && !hasDeadline) return false;
      if (deadlineFilter === 'unspecified' && hasDeadline) return false;
      if (assigneeQ && !(item.assignee || '').toLowerCase().includes(assigneeQ)) return false;
      if (
        q &&
        !`${item.task} ${item.description || ''} ${item.meetingTitle} ${item.assignee}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [items, statusFilter, priorityFilter, deadlineFilter, assigneeFilter, query]);

  const handlePatchItem = async (meetingId, itemId, patch) => {
    setError('');
    try {
      const { data } = await api.patch(`/meetings/${meetingId}/action-items/${itemId}`, patch);
      setItems((prev) =>
        prev.map((it) =>
          it._id === itemId && it.meetingId === meetingId
            ? { ...it, ...data.actionItem }
            : it
        )
      );
      setEditingKey(null);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not update action item.');
    }
  };

  const handleSendWebhook = async (item) => {
    if (!selectedHookId) {
      setError('Configure an enabled webhook integration in Settings first.');
      return;
    }
    const key = `${item.meetingId}:${item._id}`;
    setDispatchingKey(key);
    setError('');
    try {
      const { data } = await api.post(
        `/meetings/${item.meetingId}/action-items/${item._id}/webhook`,
        { integrationId: selectedHookId, approved: true }
      );
      if (data?.actionItem) {
        setItems((prev) =>
          prev.map((it) =>
            it._id === item._id && it.meetingId === item.meetingId
              ? { ...it, ...data.actionItem }
              : it
          )
        );
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Webhook dispatch failed.');
      await loadData();
    } finally {
      setDispatchingKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white flex items-center gap-2.5">
            <ListTodo className="w-6 h-6 text-indigo-400" />
            Action Item Tracker
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Track, edit, filter, and approve action items to send to Jira, Azure DevOps, or webhooks.
          </p>
        </div>

        {webhooks.length > 0 && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-400">Target Webhook:</span>
            <select
              value={selectedHookId}
              onChange={(e) => setSelectedHookId(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#0e1422] border border-white/[0.1] text-slate-200"
            >
              {webhooks.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({w.type})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Filter Bar */}
      <div className="p-4 rounded-2xl bg-[#0e1422] border border-white/[0.08] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search tasks, notes, or meetings..."
            className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white placeholder-slate-500"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-slate-200"
        >
          <option value="all">All Statuses</option>
          <option value="pending">Pending</option>
          <option value="in_progress">In Progress</option>
          <option value="completed">Completed</option>
        </select>
        <select
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
          className="px-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-slate-200"
        >
          <option value="all">All Priorities</option>
          <option value="high">High Priority</option>
          <option value="medium">Medium Priority</option>
          <option value="low">Low Priority</option>
        </select>
        <div className="flex gap-2">
          <input
            type="text"
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
            placeholder="Assignee..."
            className="flex-1 min-w-0 px-2.5 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white placeholder-slate-500"
          />
          <select
            value={deadlineFilter}
            onChange={(e) => setDeadlineFilter(e.target.value)}
            className="px-2 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-slate-200"
          >
            <option value="all">Any Due</option>
            <option value="specified">Has Deadline</option>
            <option value="unspecified">Unspecified</option>
          </select>
        </div>
      </div>

      {loading ? (
        <div className="py-16 flex justify-center">
          <Loader2 className="w-6 h-6 text-indigo-400 animate-spin" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="p-10 rounded-2xl bg-[#0e1422] border border-dashed border-white/[0.1] text-center text-sm text-slate-400">
          No action items match your filters.
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((item) => {
            const key = `${item.meetingId}:${item._id}`;
            const isEditing = editingKey === key;
            const latestDelivery =
              item.webhookDeliveries?.[item.webhookDeliveries.length - 1] || null;
            const succeededHook = item.webhookDeliveries?.find(
              (d) => d.integrationId === selectedHookId && d.status === 'success'
            );

            return (
              <div
                key={key}
                className="p-4 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-3"
              >
                {isEditing ? (
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <input
                      type="text"
                      value={editDraft.task}
                      onChange={(e) => setEditDraft((d) => ({ ...d, task: e.target.value }))}
                      className="sm:col-span-4 px-3 py-1.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white"
                      placeholder="Task title"
                    />
                    <input
                      type="text"
                      value={editDraft.description}
                      onChange={(e) => setEditDraft((d) => ({ ...d, description: e.target.value }))}
                      className="sm:col-span-3 px-3 py-1.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white"
                      placeholder="Description"
                    />
                    <input
                      type="text"
                      value={editDraft.assignee}
                      onChange={(e) => setEditDraft((d) => ({ ...d, assignee: e.target.value }))}
                      className="sm:col-span-2 px-3 py-1.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white"
                      placeholder="Assignee"
                    />
                    <input
                      type="text"
                      value={editDraft.deadline}
                      onChange={(e) => setEditDraft((d) => ({ ...d, deadline: e.target.value }))}
                      className="sm:col-span-2 px-3 py-1.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white"
                      placeholder="Deadline"
                    />
                    <div className="flex gap-1.5 sm:col-span-1 justify-end">
                      <button
                        type="button"
                        onClick={() => handlePatchItem(item.meetingId, item._id, editDraft)}
                        className="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs cursor-pointer"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingKey(null)}
                        className="px-2 py-1.5 rounded-lg text-xs text-slate-400 hover:text-white"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-medium border uppercase ${
                            PRIORITY_STYLES[item.priority || 'medium']
                          }`}
                        >
                          {item.priority || 'medium'}
                        </span>
                        <h3
                          className={`text-sm font-medium ${
                            item.status === 'completed'
                              ? 'line-through text-slate-500'
                              : 'text-white'
                          }`}
                        >
                          {item.task}
                        </h3>
                      </div>
                      {item.description && (
                        <p className="text-xs text-slate-400">{item.description}</p>
                      )}
                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                        <span>
                          Owner: <strong className="text-slate-200">{item.assignee}</strong>
                        </span>
                        <span>
                          Due: <strong className="text-slate-200">{item.deadline}</strong>
                        </span>
                        <Link
                          to={`/app/meetings/${item.meetingId}${
                            item.sourceTimestamp ? `?ts=${encodeURIComponent(item.sourceTimestamp)}` : ''
                          }`}
                          className="inline-flex items-center gap-1 text-indigo-300 hover:text-indigo-200"
                        >
                          <span>{item.meetingTitle}</span>
                          {item.sourceTimestamp && (
                            <span className="font-mono text-[11px]">
                              <Clock className="w-3 h-3 inline mr-0.5" />
                              {item.sourceTimestamp}
                            </span>
                          )}
                          <ArrowUpRight className="w-3 h-3" />
                        </Link>
                        <span className="text-slate-600">{formatMeetingDate(item.meetingDate)}</span>
                      </div>

                      {latestDelivery && (
                        <div className="text-[11px] flex items-center gap-2 pt-0.5">
                          {latestDelivery.status === 'success' ? (
                            <span className="inline-flex items-center gap-1 text-emerald-300">
                              <CheckCircle2 className="w-3 h-3" />
                              Sent to {latestDelivery.integrationName}
                              {latestDelivery.externalId ? ` (${latestDelivery.externalId})` : ''}
                              {latestDelivery.externalUrl && (
                                <a
                                  href={latestDelivery.externalUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-0.5 underline"
                                >
                                  Open <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-rose-300">
                              <AlertCircle className="w-3 h-3" />
                              {latestDelivery.integrationName} failed: {latestDelivery.errorMessage}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <select
                        value={item.status}
                        onChange={(e) =>
                          handlePatchItem(item.meetingId, item._id, { status: e.target.value })
                        }
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                          STATUS_STYLES[item.status] || STATUS_STYLES.pending
                        }`}
                      >
                        <option value="pending" className="bg-[#0e1422] text-white">Pending</option>
                        <option value="in_progress" className="bg-[#0e1422] text-white">In Progress</option>
                        <option value="completed" className="bg-[#0e1422] text-white">Completed</option>
                      </select>

                      <select
                        value={item.priority || 'medium'}
                        onChange={(e) =>
                          handlePatchItem(item.meetingId, item._id, { priority: e.target.value })
                        }
                        className="px-2 py-1.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-slate-200 cursor-pointer"
                      >
                        <option value="high">High</option>
                        <option value="medium">Medium</option>
                        <option value="low">Low</option>
                      </select>

                      <button
                        type="button"
                        onClick={() => {
                          setEditingKey(key);
                          setEditDraft({
                            task: item.task,
                            description: item.description || '',
                            assignee: item.assignee || 'Unassigned',
                            deadline: item.deadline || 'Unspecified',
                          });
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs text-slate-200 cursor-pointer"
                      >
                        Edit
                      </button>

                      {webhooks.length > 0 && (
                        <button
                          type="button"
                          disabled={dispatchingKey === key || Boolean(succeededHook)}
                          onClick={() => handleSendWebhook(item)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600/80 hover:bg-indigo-500 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
                        >
                          {dispatchingKey === key ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : latestDelivery?.status === 'failed' ? (
                            <RefreshCw className="w-3 h-3" />
                          ) : (
                            <Send className="w-3 h-3" />
                          )}
                          {succeededHook
                            ? 'Sent'
                            : latestDelivery?.status === 'failed'
                              ? 'Retry Webhook'
                              : 'Approve & Send'}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
