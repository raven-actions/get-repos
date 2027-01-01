export default async ({ github, core }) => {
  try {
    const inputOwner = core.getInput('owner')
    const inputTopics = core.getInput('topics')
    const inputOperator = core.getInput('operator') || 'OR'
    const inputMatrixUse = core.getBooleanInput('matrix_use')
    const inputFormat = core.getInput('format') || 'json'
    const inputDelimiter = core.getInput('delimiter', { trimWhitespace: false }) || `\n`

    // constraints
    const choiceOperator = ['AND', 'OR']
    const choiceFormat = ['json', 'flat']

    // validate inputs
    if (inputOwner.trim() === '') {
      throw new Error('Owner is required')
    }

    if (!choiceOperator.includes(inputOperator)) {
      throw new Error(`Invalid operator: ${inputOperator}, accepted values: ${choiceOperator.join(', ')}`)
    }

    if (!choiceFormat.includes(inputFormat)) {
      throw new Error(`Invalid format: ${inputFormat}, accepted values: ${choiceFormat.join(', ')}`)
    }

    if (inputFormat === 'flat' && inputDelimiter === '') {
      throw new Error('Delimiter is required when format is `flat`')
    }

    // topics
    let topics = []
    if (inputTopics) {
      topics = inputTopics
        .trim()
        .split(',')
        .map((element) => {
          element = element.trim()
          if (element.includes(' ')) {
            return element.split(' ')
          } else {
            return element
          }
        })
        .flat()
        .filter((element) => element !== '')
    }

    core.info(`Owner: ${inputOwner}`)
    core.info(`Topics: ${JSON.stringify(topics)}`)
    core.info(`Operator: ${inputOperator}`)
    core.info(`Matrix Use: ${inputMatrixUse}`)
    core.info(`Format: ${inputFormat}`)
    core.info(`Delimiter: ${inputDelimiter === `\n` ? '\\n' : inputDelimiter}`)

    // construct search queries
    // GitHub search allows max 5 boolean operators per query: AND uses implicit whitespace, OR is batched
    // https://docs.github.com/en/rest/search/search#limitations-on-query-length
    const searchQueries = []
    if (topics.length === 0) {
      searchQueries.push(`user:${inputOwner}`)
    } else if (inputOperator === 'AND') {
      searchQueries.push(`user:${inputOwner} ${topics.join(' ')} in:topics`)
    } else {
      const maxTopicsPerQuery = 6
      for (let i = 0; i < topics.length; i += maxTopicsPerQuery) {
        searchQueries.push(`user:${inputOwner} ${topics.slice(i, i + maxTopicsPerQuery).join(' OR ')} in:topics`)
      }
    }

    // get repos (deduplicated across queries)
    const totalCountAPILimit = 1000
    const foundRepos = new Map()
    for (const searchQuery of searchQueries) {
      core.info(`Search query: ${searchQuery}`)

      // check gh api limit
      const checkTotalCount = await github.rest.search.repos({
        q: searchQuery,
        per_page: 1,
        page: 1
      })
      if (checkTotalCount.data.total_count > totalCountAPILimit) {
        throw new Error(
          `Found more than ${totalCountAPILimit} repos. Please adjust the filter. ${totalCountAPILimit} repos is a hard limit for GitHub API query return!`
        )
      }

      const items = await github.paginate(github.rest.search.repos, {
        q: searchQuery,
        per_page: 100
      })
      for (const item of items) {
        foundRepos.set(item.full_name, item)
      }
    }
    core.info(`Found repo(s): ${foundRepos.size}`)

    // check matrix limit
    const totalCountMatrixLimit = 256
    if (inputFormat === 'json' && inputMatrixUse && foundRepos.size > totalCountMatrixLimit) {
      throw new Error(
        `Found more than ${totalCountMatrixLimit} repos. Please adjust the filter. ${totalCountMatrixLimit} repos is a hard limit for matrix job! docs: https://docs.github.com/en/actions/writing-workflows/choosing-what-your-workflow-does/running-variations-of-jobs-in-a-workflow`
      )
    }

    // construct output
    const repos = [...foundRepos.values()].map((element) => ({
      owner: element.owner.login,
      name: element.name,
      full_name: element.full_name,
      private: element.private,
      html_url: element.html_url,
      fork: element.fork,
      archived: element.archived,
      disabled: element.disabled,
      is_template: element.is_template,
      visibility: element.visibility,
      default_branch: element.default_branch
    }))

    // set outputs
    core.setOutput('count', repos.length)
    core.setOutput('repos', inputFormat === 'flat' ? repos.map((element) => element.full_name).join(inputDelimiter) : repos)
    core.setOutput('format', inputFormat)
  } catch (error) {
    core.setFailed(error.message)
  }
}
