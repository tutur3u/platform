export const tools = {
  'updates.autoCheck': 'Check automatically',
  'updates.available': '{n} new changes',
  'updates.cannotCheck':
    'Lumen cannot look for updates here. Get new versions the way you installed it.',
  'updates.standalone': 'Run this command in a terminal, then restart Lumen.',
  'updates.channelHint':
    'New versions are taken from the main branch on GitHub.',
  'updates.check': 'Check now',
  'updates.checked': 'Checked {when}',
  'updates.confirmBody':
    'Lumen backs up your data, installs the update and restarts. This page reconnects when it is back.',
  'updates.confirmTitle': 'Install {n} new changes?',
  'updates.running': 'Installing. Lumen restarts in a moment.',
  'updates.upToDate': 'Up to date',
  'updates.notice': 'Lumen update available',
  'updates.upgrade': 'Update',
  'shortcuts.everywhere': 'Everywhere',
  'shortcuts.records': 'In a dataset',
  'shortcuts.sidebar': 'Show or hide the sidebar',
  'shortcuts.chat': 'Open Chat',
  'shortcuts.new': 'Add something new',
  'shortcuts.graphMove': 'Move between records',
  'shortcuts.graphOpen': 'Open the record',
  'shortcuts.graphView': 'Move the view',
  'shortcuts.graphZoom': 'Zoom in or out',
  'shortcuts.graphAll': 'Show everything',
  'shortcuts.palette': 'Search',
  'shortcuts.search': 'Search records',
  'shortcuts.add': 'Add a record',
  'shortcuts.generate': 'Generate records',
  'shortcuts.move': 'Next or previous record',
  'shortcuts.edit': 'Edit the focused cell',
  'shortcuts.close': 'Close a panel',
  'shortcuts.link': 'Link a record while writing',
  'nav.desktopTasks': 'Tasks',
  'nav.desktopNotes': 'Notes',
  'nav.desktopCalendar': 'Calendar',
  'nav.desktopFinance': 'Finance',
  'nav.desktopUpdates': 'Nightly updates',
  'nav.graph': 'Graph',
  'graph.openData': 'Open in Explorer',
  'graph.connections': 'Connections in this view',
  'graph.noConnections': 'No connections in this view',
  'graph.details': 'Connection details',
  'spaces.switch': 'Switch project',
  'spaces.workspace': 'New library',
  'spaces.project': 'New project',
  'spaces.rename': 'Rename',
  'spaces.renameItem': 'Rename {name}',
  'spaces.local':
    'Each project has separate data, chats, memories and keys on this device. Switching opens a new view. Save your drafts first.',
  'spaces.name': 'Name',
  'spaces.first': 'First project',
  'spaces.create': 'Create and open',
  'spaces.find': 'Find',
  'spaces.findWhat': 'Find a library or project',
  'spaces.empty': 'No matching projects',
  'error.workspace_invalid_name':
    'Enter a name of up to 72 characters. Leave out passwords and keys.',
  'error.workspace_missing':
    'This project’s folder was not found. If it was moved, put it back where it was.',
  'error.workspace_duplicate':
    'This name is already used here. Choose another one.',
  'graph.title': 'Graph',
  'graph.summary': '{nodes} records, {edges} links',
  'graph.truncated': 'Showing the most linked records.',
  'graph.find': 'Find a record',
  'graph.collection': 'Dataset',
  'graph.allCollections': 'All datasets',
  'graph.linkedOnly': 'Linked only',
  'graph.canvas':
    'Graph of {nodes} records and {edges} links. Drag to move, scroll to zoom, Enter opens a record.',
  'graph.reset': 'Show the whole graph',
  'graph.legend': 'Datasets',
  'graph.empty.noRecords': 'No records yet',
  'graph.empty.noRecordsHint':
    'Add records in Explorer. Each one appears here as a mark, with lines to the records it links to.',
  'graph.empty.collectionEmpty': 'No records in this dataset',
  'graph.seeSuggested': 'See suggested links',
  'graph.showAll': 'Show all {n} records',
  'graph.suggestedEdge': 'Suggested · {words}',
  'graph.unlinked':
    'No saved links yet. To make one, open a record and choose Link a record, or type [[ in a text.',
  'sidebar.search': 'Search',
  'sidebar.mode.expanded': 'Expanded',
  'sidebar.mode.collapsed': 'Collapsed',
  'sidebar.mode.hover': 'Expand on hover',
  'sidebar.resize': 'Resize sidebar',
  'chat.threads': 'Chats',
  'chat.back': 'Back',
  'chat.noThreadsYet': 'No chats yet',
  'generate.streaming': 'Writing records: {n} of {total}',
  'generate.streamedList': 'Records received so far',
  'related.title': 'Related records',
  'related.byMeaning': 'Similar in meaning',
  'related.byWords': 'Shares words or tags',
  'related.viaEmbedding': 'Close in meaning',
  'related.viaText': 'Shares words or tags with this record',
  'import.unresolved':
    '{n} links were left out because no record has that title.',
  'ask.linkedSource': 'Linked from a record in the answer',
  'embeddings.off': 'Off',
  'embeddings.model': 'Embedding model',
  'embeddings.status': 'Index',
  'embeddings.count': '{n} of {total} records indexed',
  'embeddings.indexNow': 'Index now',
  'embeddings.indexing': 'Indexing records',
  'embeddings.indexed': 'Indexed {n} records',
  'embeddings.more': 'Lumen goes on with the rest by itself.',
  'embeddings.ready': 'All records can be found by meaning',
  'embeddings.waiting': 'Goes on after the answer in chat',
  'embeddings.start': 'Choose Index now to start',
  'embeddings.retry': 'Lumen tries again at {time}.',
  'error.embeddings_elsewhere':
    'This model is not on this computer. Choose Index now to send it your records.',
  'error.embeddings_not_ready': 'No records are indexed yet.',
  'error.embeddings_busy':
    'Records are already being indexed. Try again when it finishes.',
  'error.embeddings_off':
    'Choose a model for finding related records in Settings first.',
  'error.embeddings_model_required':
    'Choose a model for finding related records in Settings first.',
  'error.embeddings_unavailable':
    'The model for finding related records cannot be reached. Start Ollama or LM Studio and check that the model is installed.',
  'error.embeddings_waiting':
    'The model for related records is still waiting for the answer in chat to finish. Try again after that.',
  'error.embeddings_timeout':
    'The model for finding related records took too long. Try again, or choose a smaller model.',
  'error.embeddings_invalid_response':
    'Lumen cannot read this model’s answer. Choose a model made for finding related records, such as all-minilm or nomic-embed-text.',
  'error.provider_non_streaming':
    'This model cannot show records while it writes them. Turn off “Review before adding” and try again.',
  'error.import_same':
    'Some records in this file are already here. Choose the file again to say what happens to them.',
  'error.invalid_import':
    'This file was not exported from Lumen. Choose a file made with Export.',
  'error.invalid_setting':
    'This value cannot be used here. Choose another one.',
  'error.request_too_large': 'This is too much at once. Try a smaller file.',
  'error.logs_unavailable':
    'The log cannot be read right now. Try again in a moment.',
  'error.backup_unavailable':
    'The backup could not be made. Check that the disk has free space, then try again.',
  'error.cannot_delete_default': 'Built-in datasets cannot be deleted.',
  'error.upgrade_busy': 'An update is already being installed.',
  'error.upgrade_dirty':
    'Files in the Lumen folder were changed by hand, so it cannot update. Run lumen upgrade in a terminal to see which ones.',
  'error.upgrade_failed':
    'The update failed, so Lumen kept the version you had. Settings → History shows what went wrong.',
  'error.generic':
    'Something went wrong. Try again. If it happens again, look in Settings → History.',
};
